// Local dev CORS proxy — sirf `expo start --web` ke liye.
// Chalane ka tareeka:  npm i -D http-proxy   phir   node proxy.js
// App (web, __DEV__) ab http://localhost:8082/api par request bhejta hai (AuthApi.js me WEB_DEV_PROXY_URL).
const fs = require('fs');
const path = require('path');
const http = require('http');
const httpProxy = require('http-proxy');

// Plain Node .env apne aap load nahi karta — yahan haath se padh lete hain (keys/values trim karke).
try {
  const envText = fs.readFileSync(path.join(__dirname, '.env'), 'utf8');
  envText.split(/\r?\n/).forEach((line) => {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  });
} catch (e) { /* .env na ho to neeche ka default chalega */ }

const PORT = 8082;
// ⚠️ API host (apiuat), website host (uat) nahi.
const TARGET = (process.env.EXPO_PUBLIC_API_ORIGIN || 'https://uatapi.bhartiyamahitiadhikar.com').replace(/\/+$/, '');

const proxy = httpProxy.createProxyServer({});

// Upstream ke apne CORS headers hata do, warna duplicate "Access-Control-Allow-Origin: *, *" se browser block karta hai
proxy.on('proxyRes', (proxyRes, req) => {
  Object.keys(proxyRes.headers).forEach((h) => {
    if (h.toLowerCase().startsWith('access-control-')) delete proxyRes.headers[h];
  });
  console.log(`${req.method} ${req.url} -> ${proxyRes.statusCode}`);
});

http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept, X-Requested-With, Origin, X-HTTP-Method-Override');
  res.setHeader('Access-Control-Max-Age', '86400');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  proxy.web(req, res, { target: TARGET, changeOrigin: true, secure: true, proxyTimeout: 300000, timeout: 300000 }, (err) => {
    console.error('Proxy error:', err.message);
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
    }
    res.end(JSON.stringify({ message: 'Proxy error', error: err.message }));
  });
}).listen(PORT, () => {
  console.log(`CORS dev proxy running -> http://localhost:${PORT}  (forwarding to ${TARGET})`);
});