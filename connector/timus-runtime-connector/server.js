#!/usr/bin/env node
'use strict';

/**
 * Timus Runtime MCP Server (stdio, zero dependencies).
 * Implements the subset of MCP needed by WorkBuddy: initialize / ping / tools/list / tools/call.
 * stdout carries JSON-RPC messages only; all diagnostics go to stderr.
 */

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');
const readline = require('readline');

const SERVER_NAME = 'timus-runtime';
const SERVER_VERSION = '1.3.0';
const DEFAULT_PROTOCOL_VERSION = '2024-11-05';
const DEFAULT_TIMEOUT_MS = 60000;

const PATHS = {
  add: '/api/lowcode/normal/dify/app/table/record/add',
  edit: '/api/lowcode/normal/dify/app/table/record/edit',
  remove: '/api/lowcode/normal/dify/app/table/record/delete',
  page: '/api/lowcode/normal/dify/app/table/record/page',
  info: '/api/lowcode/normal/dify/app/table/record/info'
};

/* ------------------------------------------------------------------ *
 * Configuration
 * ------------------------------------------------------------------ */

/**
 * 本地调试兜底：仅在显式传入 --local-env 时读取同目录 .env.local。
 * 默认关闭；生产凭据只由 WorkBuddy 连接设置注入进程环境变量。
 * .env.local 已被 .gitignore 忽略，禁止打包/提交，且应按已泄露凭据轮换。
 */
function loadLocalEnv() {
  const file = path.join(__dirname, '.env.local');
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (_) {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

function normalizeBaseUrl(raw) {
  let value = (raw || '').trim();
  if (!value) return '';
  if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
  // 用户可能误填了完整接口路径，这里只保留协议 + 域名 + 端口
  const match = value.match(/^(https?:\/\/[^/]+)/i);
  return match ? match[1] : value;
}

function normalizeToken(raw) {
  return (raw || '').trim().replace(/^bearer\s+/i, '');
}

function maskToken(token) {
  return token ? '****' : '';
}

function maskHost(raw) {
  try {
    return new URL(raw).protocol + '//***';
  } catch (_) {
    return '(已配置)';
  }
}

function isUnresolved(value) {
  return typeof value === 'string' && /^\$\{[A-Z_]+\}$/.test(value.trim());
}

function redactText(value, maxLen) {
  let text = String(value === undefined || value === null ? '' : value);
  text = text.replace(/Bearer\s+[A-Za-z0-9._+\/=-]+/gi, 'Bearer ****');
  text = text.replace(
    /["']?(client_token|access_token|token|authorization|secret)["']?\s*[:=]\s*["']?[A-Za-z0-9._+\/=-]{8,}["']?/gi,
    '$1=****'
  );
  const limit = maxLen || 300;
  return text.length > limit ? text.slice(0, limit) + '…（已截断）' : text;
}

function getConfig() {
  const rawBase = (process.env.API_BASE_URL || '').trim();
  const rawToken = (process.env.CLIENT_TOKEN || '').trim();
  const unresolved = isUnresolved(rawBase) || isUnresolved(rawToken);
  return {
    baseUrl: unresolved ? '' : normalizeBaseUrl(rawBase),
    token: unresolved ? '' : normalizeToken(rawToken),
    unresolved,
    timeout: Number(process.env.REQUEST_TIMEOUT_MS) > 0 ? Number(process.env.REQUEST_TIMEOUT_MS) : DEFAULT_TIMEOUT_MS
  };
}

function log(message) {
  process.stderr.write('[timus-runtime] ' + redactText(message, 500) + '\n');
}

/* ------------------------------------------------------------------ *
 * HTTP layer
 * ------------------------------------------------------------------ */

const HINTS = {
  missing_base_url: '请在连接器设置中填写「服务地址」（形如 https://your-domain.com，不要带 /api 路径）。',
  missing_token: '请在连接器设置中填写「访问令牌」（Bearer 之后的 client_token）。',
  placeholder_config:
    '连接设置未生效（检测到未替换的 ${...} 占位符），请在 WorkBuddy 的 timus-runtime 连接设置中填写服务地址与访问令牌。',
  unauthorized: '访问令牌无效或已过期，请在连接器设置中更新「访问令牌」后重试。',
  forbidden: '当前令牌没有该部落/表的访问权限，请确认令牌所属账号的权限范围。',
  not_found: '接口不存在，请确认「服务地址」是否正确（不要包含 /api 前缀）。',
  timeout: '请求超时，请检查网络连通性或适当增大 REQUEST_TIMEOUT_MS。',
  response_stream_error: '响应流中断，请稍后重试；不要重复提交同一条写入请求。',
  response_aborted: '响应在传输过程中被中断，请稍后重试；不要重复提交同一条写入请求。',
  kits_lowcode_error_table_config_not_found:
    '部落编码或表名在该集群下没有配置，请检查 app_name 与 table_name 是否与平台配置一致。'
};

function extractBodyError(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const rawCode = typeof data.code === 'string' ? data.code.trim() : '';
  const successCode = ['0', '200', 'ok', 'success'].includes(rawCode.toLowerCase());
  const code =
    typeof data.errorCode === 'string' && data.errorCode.trim()
      ? data.errorCode.trim()
      : rawCode && !successCode && data.success !== true
        ? rawCode
        : '';
  const failedByFlag = data.success === false;
  if (!code && !failedByFlag) return null;
  return {
    errorPath: data.errorPath,
    errorCode: code || 'upstream_failure',
    errorMessage: data.errorMessage || data.message || '',
    traceId: data.traceId
  };
}

/**
 * @returns {Promise<{ok: boolean, status: number, data: any, error?: object}>}
 */
function callApi({ path, query, body }) {
  const { baseUrl, token, timeout, unresolved } = getConfig();

  if (unresolved) {
    return Promise.resolve({
      ok: false,
      status: 0,
      error: { errorCode: 'placeholder_config', errorMessage: HINTS.placeholder_config }
    });
  }
  if (!baseUrl) {
    return Promise.resolve({
      ok: false,
      status: 0,
      error: { errorCode: 'missing_base_url', errorMessage: HINTS.missing_base_url }
    });
  }
  if (!token) {
    return Promise.resolve({
      ok: false,
      status: 0,
      error: { errorCode: 'missing_token', errorMessage: HINTS.missing_token }
    });
  }

  let target;
  try {
    target = new URL(baseUrl + path);
  } catch (err) {
    return Promise.resolve({
      ok: false,
      status: 0,
      error: { errorCode: 'invalid_base_url', errorMessage: '服务地址格式不合法' }
    });
  }

  if (query) {
    for (const key of Object.keys(query)) {
      const value = query[key];
      if (value === undefined || value === null || value === '') continue;
      target.searchParams.set(key, String(value));
    }
  }

  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
  const headers = {
    Authorization: 'Bearer ' + token,
    Accept: 'application/json',
    'User-Agent': 'timus-runtime-connector/' + SERVER_VERSION
  };
  if (payload) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = payload.length;
  }

  const transport = target.protocol === 'http:' ? http : https;
  log('POST ' + target.pathname + ' token=' + (token ? maskToken(token) : '(未配置)'));

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = transport.request(
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        path: target.pathname + target.search,
        method: 'POST',
        headers
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('aborted', () => {
          finish({
            ok: false,
            status: 0,
            error: { errorCode: 'response_aborted', errorMessage: HINTS.response_aborted }
          });
        });
        res.on('error', (err) => {
          finish({
            ok: false,
            status: 0,
            error: {
              errorCode: 'response_stream_error',
              errorMessage: redactText('响应流中断：' + (err && err.message ? err.message : String(err)))
            }
          });
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8').trim();
          let data = text;
          if (text) {
            try {
              data = JSON.parse(text);
            } catch (_) {
              data = text;
            }
          } else {
            data = null;
          }

          const status = res.statusCode || 0;
          const bodyError = extractBodyError(data);

          if (status < 200 || status >= 300 || bodyError) {
            const error = bodyError
              ? {
                  errorPath: bodyError.errorPath,
                  errorCode: bodyError.errorCode,
                  errorMessage: bodyError.errorMessage,
                  traceId: bodyError.traceId
                }
              : {
                  errorCode: status === 401 ? 'unauthorized' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : 'http_' + status,
                  errorMessage: typeof data === 'string' ? redactText(data, 500) : '接口返回 HTTP ' + status
                };
            if (!error.errorMessage && error.errorCode && HINTS[error.errorCode]) {
              error.errorMessage = HINTS[error.errorCode];
            }
            finish({ ok: false, status, data, error });
            return;
          }

          finish({ ok: true, status, data });
        });
      }
    );

    req.setTimeout(timeout, () => {
      const err = new Error('请求超时（' + timeout + 'ms）');
      err.code = 'ETIMEDOUT';
      req.destroy(err);
    });

    req.on('error', (err) => {
      const timedOut = Boolean(err && (err.code === 'ETIMEDOUT' || /请求超时/.test(err.message || '')));
      finish({
        ok: false,
        status: 0,
        error: {
          errorCode: timedOut ? 'timeout' : 'network_error',
          errorMessage: timedOut
            ? HINTS.timeout
            : redactText('无法连接目标服务：' + (err && err.message ? err.message : String(err)))
        }
      });
    });

    if (payload) req.write(payload);
    req.end();
  });
}

/* ------------------------------------------------------------------ *
 * Helpers for tool arguments
 * ------------------------------------------------------------------ */

class ToolError extends Error {}

function requireStrings(args, names) {
  for (const name of names) {
    const value = args[name];
    if (typeof value !== 'string' || !value.trim()) {
      throw new ToolError('参数 ' + name + ' 必填，且必须是非空字符串');
    }
  }
}

function optionalArray(args, name) {
  const value = args[name];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new ToolError('参数 ' + name + ' 必须是数组');
  return value;
}

function mapFieldList(list) {
  return list.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ToolError('fields[' + index + '] 必须是对象，形如 {"name": "sys.to_do", "value": "..."}');
    }
    if (typeof item.name !== 'string' || !item.name.trim()) {
      throw new ToolError('fields[' + index + '].name 必填，且必须是非空字符串');
    }
    if (!Object.prototype.hasOwnProperty.call(item, 'value')) {
      throw new ToolError('fields[' + index + '].value 必填（可以是空字符串或对象）');
    }
    return { name: item.name, value: item.value };
  });
}

function mapQueryFieldList(list, flagName) {
  return list.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ToolError(flagName + '[' + index + '] 必须是对象，形如 {"name": "sys.to_do_status", "operator": "eq", "value": "..."}');
    }
    if (typeof item.name !== 'string' || !item.name.trim()) {
      throw new ToolError(flagName + '[' + index + '].name 必填，且必须是非空字符串');
    }
    const mapped = { name: item.name };
    if (item.operator !== undefined && item.operator !== null && item.operator !== '') {
      if (typeof item.operator !== 'string') throw new ToolError(flagName + '[' + index + '].operator 必须是字符串');
      mapped.operator = item.operator;
    }
    if (item.value !== undefined && item.value !== null) {
      if (typeof item.value === 'string') {
        mapped.value = item.value;
      } else if (typeof item.value === 'number' || typeof item.value === 'boolean') {
        mapped.value = String(item.value);
      } else {
        throw new ToolError(flagName + '[' + index + '].value 必须是字符串（日期可用 today/tomorrow 等特殊值）');
      }
    }
    return mapped;
  });
}

function mapCompositeQuery(list) {
  return list.map((group, index) => {
    if (!group || typeof group !== 'object' || Array.isArray(group)) {
      throw new ToolError('composite_query[' + index + '] 必须是对象，形如 {"conjunction": "OR", "query_fields": [...]}');
    }
    const inner = optionalArray(group, 'query_fields');
    if (!inner || !inner.length) {
      throw new ToolError('composite_query[' + index + '].query_fields 不能为空');
    }
    const mapped = { queryFieldList: mapQueryFieldList(inner, 'composite_query[' + index + '].query_fields') };
    if (group.conjunction !== undefined && group.conjunction !== null && group.conjunction !== '') {
      if (typeof group.conjunction !== 'string') throw new ToolError('composite_query[' + index + '].conjunction 必须是字符串');
      mapped.conjunction = group.conjunction;
    }
    return mapped;
  });
}

function mapSortFields(list) {
  return list.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ToolError('sort_fields[' + index + '] 必须是对象，形如 {"name": "sys.to_do_status", "ascend": true}');
    }
    if (typeof item.name !== 'string' || !item.name.trim()) {
      throw new ToolError('sort_fields[' + index + '].name 必填，且必须是非空字符串');
    }
    const mapped = { name: item.name };
    if (item.ascend !== undefined && item.ascend !== null) {
      if (typeof item.ascend !== 'boolean') throw new ToolError('sort_fields[' + index + '].ascend 必须是布尔值');
      mapped.ascend = item.ascend;
    }
    return mapped;
  });
}

function mapReturnFields(list) {
  return list.map((item, index) => {
    if (typeof item !== 'string' || !item.trim()) {
      throw new ToolError('return_fields[' + index + '] 必须是字段名字符串');
    }
    return { name: item.trim() };
  });
}

/* ------------------------------------------------------------------ *
 * Response helpers
 * ------------------------------------------------------------------ */

function formatError(status, error) {
  const code = (error && error.errorCode) || 'unknown_error';
  const lines = [];
  lines.push(status ? '调用 Timus Runtime 接口失败（HTTP ' + status + '）' : '无法调用 Timus Runtime 接口');
  if (error && error.errorMessage) lines.push('原因：' + redactText(error.errorMessage));
  if (error && error.errorPath) lines.push('路径：' + redactText(error.errorPath));
  lines.push('错误码：' + code);
  if (error && error.traceId) lines.push('traceId：' + redactText(error.traceId));
  const hint = HINTS[code];
  if (hint && hint !== (error && error.errorMessage)) lines.push('建议：' + hint);
  return lines.join('\n');
}

/* ------------------------------------------------------------------ *
 * Tool definitions
 * ------------------------------------------------------------------ */

const APP_FIELD = { type: 'string', description: '部落编码（teamCode），如 03.TASK.TIMUS' };
const TABLE_FIELD = { type: 'string', description: '多维表名称，如 Backlog（需与平台配置的表名一致）' };
const RECORD_ID_FIELD = { type: 'string', description: '记录 id，可先用 apaas_page_records 或 apaas_get_record 获得' };

const PAYLOAD_FIELDS = {
  type: 'array',
  description: '字段列表，字段名形如 sys.to_do；value 可为字符串、数字、对象等任意 JSON',
  minItems: 1,
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '表字段名' },
      value: { description: '表字段值（任意 JSON）' }
    },
    required: ['name', 'value'],
    additionalProperties: false
  }
};

const QUERY_FIELDS = {
  type: 'array',
  description:
    '简单查询条件。operator 默认 eq；飞书有值数据支持 eq/neq/like/nlike/gt/ge/lt/le，无值数据支持 is/isnot；value 为字符串，日期可用 today/tomorrow 等特殊值',
  minItems: 1,
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '表字段名' },
      operator: { type: 'string', description: '操作符，默认 eq' },
      value: { type: 'string', description: '字段值（字符串；日期可用特殊值，如 today、pastWeek）' }
    },
    required: ['name'],
    additionalProperties: false
  }
};

const SORT_FIELDS = {
  type: 'array',
  description: '排序字段列表',
  items: {
    type: 'object',
    properties: {
      name: { type: 'string', description: '表字段名' },
      ascend: { type: 'boolean', description: '是否正序，默认 true' }
    },
    required: ['name'],
    additionalProperties: false
  }
};

const COMPOSITE_QUERY = {
  type: 'array',
  description: '复杂查询条件：多个条件组之间按 conjunction 连接，组内 query_fields 也按 group.conjunction 连接。与 query_fields 二选一',
  minItems: 1,
  items: {
    type: 'object',
    properties: {
      conjunction: { type: 'string', enum: ['AND', 'OR'], description: '组内条件连接方式，默认 AND' },
      query_fields: { type: 'array', minItems: 1, items: QUERY_FIELDS.items }
    },
    required: ['query_fields'],
    additionalProperties: false
  }
};

const TOOLS = [
  {
    name: 'apaas_add_record',
    description:
      '向指定部落的多维表中新增一条记录。新增前建议先用 apaas_page_records 查询同表记录，确认字段名与取值结构。',
    inputSchema: {
      type: 'object',
      properties: {
        app_name: APP_FIELD,
        table_name: TABLE_FIELD,
        fields: PAYLOAD_FIELDS
      },
      required: ['app_name', 'table_name', 'fields'],
      additionalProperties: false
    },
    async handler(args) {
      requireStrings(args, ['app_name', 'table_name']);
      const fields = optionalArray(args, 'fields');
      if (!fields || !fields.length) throw new ToolError('参数 fields 必填，且至少包含一个字段');

      return callApi({
        path: PATHS.add,
        body: {
          appName: args.app_name,
          tableName: args.table_name,
          record: { payloadFieldList: mapFieldList(fields) }
        }
      });
    }
  },
  {
    name: 'apaas_edit_record',
    description:
      '修改指定部落多维表中的一条记录。用 record_id 定位，或用 query_fields 组合唯一定位（两者至少提供一个；同时提供时以 record_id 为准）。修改前建议先查询确认目标记录。',
    inputSchema: {
      type: 'object',
      properties: {
        app_name: APP_FIELD,
        table_name: TABLE_FIELD,
        record_id: RECORD_ID_FIELD,
        query_fields: Object.assign({}, QUERY_FIELDS, { description: '查询条件；查出的数据必须唯一，否则接口会失败' }),
        fields: Object.assign({}, PAYLOAD_FIELDS, { description: '要修改的字段列表（新值）' })
      },
      required: ['app_name', 'table_name', 'fields'],
      additionalProperties: false
    },
    async handler(args) {
      requireStrings(args, ['app_name', 'table_name']);
      const fields = optionalArray(args, 'fields');
      if (!fields || !fields.length) throw new ToolError('参数 fields 必填，且至少包含一个字段');

      const queryFields = optionalArray(args, 'query_fields');
      const recordId = typeof args.record_id === 'string' && args.record_id.trim() ? args.record_id.trim() : '';
      if (!recordId && !queryFields) {
        throw new ToolError('record_id 与 query_fields 至少提供一个（用于唯一定位要修改的记录）');
      }

      const record = {};
      if (recordId) record.id = recordId;
      if (queryFields) record.queryFieldList = mapQueryFieldList(queryFields, 'query_fields');
      record.payloadFieldList = mapFieldList(fields);

      return callApi({
        path: PATHS.edit,
        body: { appName: args.app_name, tableName: args.table_name, record }
      });
    }
  },
  {
    name: 'apaas_delete_record',
    description:
      '【破坏性操作】删除指定部落多维表中的一条记录。优先使用 record_id（推荐，先查询确认后再删除）；没有 id 时用 query_fields 唯一定位。删除不可撤销，执行前必须与用户确认目标记录。',
    inputSchema: {
      type: 'object',
      properties: {
        app_name: APP_FIELD,
        table_name: TABLE_FIELD,
        record_id: RECORD_ID_FIELD,
        query_fields: Object.assign({}, QUERY_FIELDS, { description: '删除条件；查出的数据必须唯一，否则接口会失败' })
      },
      required: ['app_name', 'table_name'],
      additionalProperties: false
    },
    async handler(args) {
      requireStrings(args, ['app_name', 'table_name']);
      const recordId = typeof args.record_id === 'string' && args.record_id.trim() ? args.record_id.trim() : '';
      const queryFields = optionalArray(args, 'query_fields');
      if (!recordId && !queryFields) {
        throw new ToolError('record_id 与 query_fields 至少提供一个（用于唯一定位要删除的记录）');
      }

      const record = {};
      if (recordId) record.id = recordId;
      if (queryFields) record.queryFieldList = mapQueryFieldList(queryFields, 'query_fields');

      return callApi({
        path: PATHS.remove,
        body: { appName: args.app_name, tableName: args.table_name, record }
      });
    }
  },
  {
    name: 'apaas_page_records',
    description:
      '分页查询指定部落多维表的数据。支持简单条件（query_fields + conjunction）、复杂条件（composite_query）、排序（sort_fields）与指定返回字段（return_fields）。飞书数据源续页时，把上一页返回的 pageToken 传入 page_token。',
    inputSchema: {
      type: 'object',
      properties: {
        app_name: APP_FIELD,
        table_name: TABLE_FIELD,
        page_num: { type: 'string', description: '页码，从 1 开始（飞书数据源续页时传 page_token）' },
        page_size: { type: 'string', description: '每页条数，如 10、20、50' },
        page_token: { type: 'string', description: '飞书数据源上一页返回的 pageToken，独立透传，不与 page_num 混用' },
        conjunction: { type: 'string', enum: ['AND', 'OR'], description: '多个查询条件的连接方式，默认 AND' },
        query_fields: QUERY_FIELDS,
        composite_query: COMPOSITE_QUERY,
        sort_fields: SORT_FIELDS,
        return_fields: {
          type: 'array',
          description: '需要返回的字段名字符串数组；省略则按服务端默认字段返回',
          items: { type: 'string', description: '表字段名，如 sys.to_do' }
        }
      },
      required: ['app_name', 'table_name', 'page_size'],
      additionalProperties: false
    },
    async handler(args) {
      requireStrings(args, ['app_name', 'table_name', 'page_size']);

      const pageToken = typeof args.page_token === 'string' && args.page_token.trim() ? args.page_token.trim() : '';
      const pageNum = typeof args.page_num === 'string' && args.page_num.trim() ? args.page_num.trim() : '1';

      const record = {};
      if (args.conjunction) {
        if (args.conjunction !== 'AND' && args.conjunction !== 'OR') {
          throw new ToolError('参数 conjunction 只能是 AND 或 OR');
        }
        record.conjunction = args.conjunction;
      }

      const queryFields = optionalArray(args, 'query_fields');
      const compositeQuery = optionalArray(args, 'composite_query');
      if (queryFields && compositeQuery) {
        throw new ToolError('query_fields 与 composite_query 二选一，不能同时提供');
      }
      if (queryFields) record.queryFieldList = mapQueryFieldList(queryFields, 'query_fields');
      if (compositeQuery) record.compositeQueryFieldList = mapCompositeQuery(compositeQuery);

      const sortFields = optionalArray(args, 'sort_fields');
      if (sortFields) record.sortFieldList = mapSortFields(sortFields);

      const returnFields = optionalArray(args, 'return_fields');
      if (returnFields) record.payloadFieldList = mapReturnFields(returnFields);

      const query = { pageNum, pageSize: args.page_size };
      if (pageToken) query.pageToken = pageToken;

      return callApi({
        path: PATHS.page,
        query,
        body: { appName: args.app_name, tableName: args.table_name, record }
      });
    }
  },
  {
    name: 'apaas_get_record',
    description: '按记录 id 获取指定部落多维表的一条记录详情（字段名与字段值列表）。',
    inputSchema: {
      type: 'object',
      properties: {
        app_name: APP_FIELD,
        table_name: TABLE_FIELD,
        record_id: RECORD_ID_FIELD
      },
      required: ['app_name', 'table_name', 'record_id'],
      additionalProperties: false
    },
    async handler(args) {
      requireStrings(args, ['app_name', 'table_name', 'record_id']);
      return callApi({
        path: PATHS.info,
        body: {
          appName: args.app_name,
          tableName: args.table_name,
          record: { id: args.record_id }
        }
      });
    }
  }
];

const TOOL_MAP = new Map(TOOLS.map((tool) => [tool.name, tool]));

/* ------------------------------------------------------------------ *
 * MCP stdio transport
 * ------------------------------------------------------------------ */

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message, data) {
  const error = { code, message };
  if (data !== undefined) error.data = data;
  send({ jsonrpc: '2.0', id, error });
}

function serializeToolResult(response) {
  if (!response.ok) {
    return { content: [{ type: 'text', text: formatError(response.status, response.error) }], isError: true };
  }

  const data = response.data;
  const raw = data === null || data === undefined ? '{"data":null}' : typeof data === 'string' ? data : JSON.stringify(data);
  return { content: [{ type: 'text', text: redactText(raw, 4000) }] };
}

async function handleToolsCall(id, params) {
  const name = params && params.name;
  const args = (params && params.arguments) || {};

  if (typeof name !== 'string') {
    sendError(id, -32602, 'tools/call 缺少 name 参数');
    return;
  }

  const tool = TOOL_MAP.get(name);
  if (!tool) {
    sendError(id, -32602, '未知工具：' + name);
    return;
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    sendError(id, -32602, 'tools/call 的 arguments 必须是对象');
    return;
  }

  try {
    const response = await tool.handler(args);
    sendResult(id, serializeToolResult(response));
  } catch (err) {
    if (err instanceof ToolError) {
      sendResult(id, { content: [{ type: 'text', text: '参数错误：' + err.message }], isError: true });
      return;
    }
    log('工具 ' + name + ' 执行异常：' + (err && err.stack ? err.stack : err));
    sendResult(id, {
      content: [{ type: 'text', text: '工具执行异常：' + redactText(err && err.message ? err.message : String(err)) }],
      isError: true
    });
  }
}

function handleMessage(message) {
  if (!message || typeof message !== 'object') return;
  const { id, method, params } = message;

  // notifications（无 id）不需要响应
  if (id === undefined || id === null) {
    return;
  }

  switch (method) {
    case 'initialize': {
      const requested = params && typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL_VERSION;
      sendResult(id, {
        protocolVersion: requested,
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        instructions:
          'Timus Runtime 部落多维表连接器。先用 apaas_page_records 查询数据并确认字段结构，再执行新增、修改或删除。'
      });
      return;
    }
    case 'ping':
      sendResult(id, {});
      return;
    case 'tools/list':
      sendResult(id, {
        tools: TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema
        }))
      });
      return;
    case 'tools/call':
      handleToolsCall(id, params).catch((err) => {
        log('tools/call 处理失败：' + (err && err.stack ? err.stack : err));
        sendError(id, -32603, '内部错误');
      });
      return;
    case 'resources/list':
      sendResult(id, { resources: [] });
      return;
    case 'prompts/list':
      sendResult(id, { prompts: [] });
      return;
    default:
      sendError(id, -32601, '不支持的方法：' + String(method));
  }
}

function start() {
  const config = getConfig();
  log(
    'MCP server 已启动 baseUrl=' +
      (config.baseUrl ? maskHost(config.baseUrl) : '(未配置)') +
      ' token=' +
      (config.token ? maskToken(config.token) : '(未配置)')
  );

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let message;
    try {
      message = JSON.parse(trimmed);
    } catch (err) {
      sendError(null, -32700, 'JSON 解析失败');
      return;
    }
    try {
      handleMessage(message);
    } catch (err) {
      log('消息处理异常：' + (err && err.stack ? err.stack : err));
      if (message && message.id !== undefined && message.id !== null) {
        sendError(message.id, -32603, '内部错误');
      }
    }
  });

  rl.on('close', () => {
    // 不强制退出：若有在途 HTTP 请求，让事件循环自然跑完，
    // 否则管道式调用（stdin 提前关闭）会丢失响应。
    log('stdin 已关闭，等待在途请求完成');
  });
}

function main() {
  const argv = process.argv.slice(2);
  // 默认不读取本地凭据文件；仅本地调试显式启用。
  if (argv.includes('--local-env')) loadLocalEnv();
  if (argv.includes('--version') || argv.includes('-v')) {
    process.stdout.write(SERVER_NAME + ' ' + SERVER_VERSION + '\n');
    return;
  }
  if (argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(
      [
        'Timus Runtime MCP Server（stdio）',
        '',
        '通常由 WorkBuddy 自动启动；服务地址与访问令牌由连接设置注入进程环境变量。',
        '  API_BASE_URL=https://your-domain.com CLIENT_TOKEN=xxx node server.js',
        '  --local-env          显式读取同目录 .env.local（默认关闭，仅本地调试）',
        '',
        '凭据治理：生产凭据只由 WorkBuddy 连接设置提供，不写入对话、文件或产物；',
        '本地 .env.local 会明文落盘，按已泄露凭据轮换并移出工作区。',
        '',
        '环境变量：',
        '  API_BASE_URL        服务地址（必填，不带 /api 前缀）',
        '  CLIENT_TOKEN        访问令牌（必填，无需 Bearer 前缀）',
        '  REQUEST_TIMEOUT_MS  请求超时毫秒数，默认 60000'
      ].join('\n') + '\n'
    );
    return;
  }
  start();
}

main();
