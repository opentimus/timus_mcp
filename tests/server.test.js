'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const readline = require('node:readline');
const { spawn } = require('node:child_process');

const SERVER = path.join(__dirname, '..', 'connector', 'timus-runtime-connector', 'server.js');
const TOKEN = 'TEST_TOKEN_123456';
const HOST = '127.0.0.1';

function startMock(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, HOST, () => resolve(server));
  });
}

function closeMock(server) {
  if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
  return new Promise((resolve) => server.close(resolve));
}

function startMcp(baseUrl, extraEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER], {
      env: Object.assign({}, process.env, { API_BASE_URL: baseUrl, CLIENT_TOKEN: TOKEN }, extraEnv || {}),
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const queue = [];
    const pending = [];
    const stderr = [];
    child.stderr.on('data', (chunk) => stderr.push(String(chunk)));
    const rl = readline.createInterface({ input: child.stdout });
    rl.on('line', (line) => {
      let message;
      try {
        message = JSON.parse(line);
      } catch (_) {
        message = { raw: line };
      }
      if (pending.length) pending.shift()(message);
      else queue.push(message);
    });
    child.on('error', reject);
    setTimeout(() => {
      resolve({
        send(message) {
          return new Promise((done) => {
            if (queue.length) done(queue.shift());
            else pending.push(done);
            child.stdin.write(JSON.stringify(message) + '\n');
          });
        },
        close() {
          child.kill();
          return new Promise((done) => child.on('exit', done));
        },
        stderr() {
          return stderr.join('');
        }
      });
    }, 250);
  });
}

test('initialize 返回 serverInfo', async () => {
  const mock = await startMock((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  const client = await startMcp('http://' + HOST + ':' + mock.address().port);
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05' }
    });
    assert.equal(response.result.serverInfo.name, 'timus-runtime');
    assert.equal(response.result.serverInfo.version, '1.2.0');
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('tools/list 返回 5 个工具', async () => {
  const mock = await startMock((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{}');
  });
  const client = await startMcp('http://' + HOST + ':' + mock.address().port);
  try {
    const response = await client.send({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const names = response.result.tools.map((tool) => tool.name);
    assert.deepEqual(names, [
      'apaas_add_record',
      'apaas_edit_record',
      'apaas_delete_record',
      'apaas_page_records',
      'apaas_get_record'
    ]);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('apaas_add_record 发送正确请求体并返回记录 ID', async () => {
  let captured = null;
  const mock = await startMock((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      captured = {
        method: req.method,
        url: req.url,
        authorization: req.headers.authorization,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8'))
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: 'rec_test_1', traceId: 'trace-1' }));
    });
  });
  const client = await startMcp('http://' + HOST + ':' + mock.address().port);
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'apaas_add_record',
        arguments: {
          app_name: '03.SPMP.TIMUS',
          table_name: '客户',
          fields: [
            { name: 'S.客户', value: '远景科技' },
            { name: 'S.联系方式', value: '010-88886666' }
          ]
        }
      }
    });
    assert.equal(captured.method, 'POST');
    assert.equal(captured.url, '/api/lowcode/normal/dify/app/table/record/add');
    assert.equal(captured.authorization, 'Bearer ' + TOKEN);
    assert.deepEqual(captured.body, {
      appName: '03.SPMP.TIMUS',
      tableName: '客户',
      record: {
        payloadFieldList: [
          { name: 'S.客户', value: '远景科技' },
          { name: 'S.联系方式', value: '010-88886666' }
        ]
      }
    });
    assert.match(response.result.content[0].text, /rec_test_1/);
    assert.equal(response.result.isError, undefined);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('HTTP 401 归一化为 unauthorized 并保留 traceId', async () => {
  const mock = await startMock((req, res) => {
    res.writeHead(401, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ errorCode: 'unauthorized', errorMessage: 'token expired', traceId: 'trace-401' }));
  });
  const client = await startMcp('http://' + HOST + ':' + mock.address().port);
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'apaas_get_record', arguments: { app_name: 'a', table_name: 'b', record_id: 'c' } }
    });
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /HTTP 401/);
    assert.match(response.result.content[0].text, /unauthorized/);
    assert.match(response.result.content[0].text, /trace-401/);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('非 JSON 响应按文本返回且不崩溃', async () => {
  const mock = await startMock((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('plain-text-response');
  });
  const client = await startMcp('http://' + HOST + ':' + mock.address().port);
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'apaas_get_record', arguments: { app_name: 'a', table_name: 'b', record_id: 'c' } }
    });
    assert.match(response.result.content[0].text, /plain-text-response/);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('请求超时返回 timeout 错误码', async () => {
  const mock = await startMock(() => {});
  const client = await startMcp('http://' + HOST + ':' + mock.address().port, { REQUEST_TIMEOUT_MS: '100' });
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'apaas_get_record', arguments: { app_name: 'a', table_name: 'b', record_id: 'c' } }
    });
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /错误码：timeout/);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('响应与日志中的令牌被脱敏', async () => {
  const mock = await startMock((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ data: 'ok', token: 'abcdefgh12345678' }));
  });
  const client = await startMcp('http://' + HOST + ':' + mock.address().port);
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'apaas_get_record', arguments: { app_name: 'a', table_name: 'b', record_id: 'c' } }
    });
    const text = response.result.content[0].text;
    assert.doesNotMatch(text, /abcdefgh12345678/);
    assert.match(text, /token=\*\*\*\*/);
    assert.doesNotMatch(client.stderr(), new RegExp(TOKEN));
    assert.doesNotMatch(client.stderr(), /127\.0\.0\.1/);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});

test('未替换的 ${...} 占位符被判定为未配置', async () => {
  const mock = await startMock((req, res) => {
    res.writeHead(200);
    res.end('{}');
  });
  const client = await startMcp('${API_BASE_URL}', { CLIENT_TOKEN: '${CLIENT_TOKEN}' });
  try {
    const response = await client.send({
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: { name: 'apaas_get_record', arguments: { app_name: 'a', table_name: 'b', record_id: 'c' } }
    });
    assert.equal(response.result.isError, true);
    assert.match(response.result.content[0].text, /placeholder_config/);
    assert.match(response.result.content[0].text, /连接设置未生效/);
  } finally {
    await client.close();
    await closeMock(mock);
  }
});
