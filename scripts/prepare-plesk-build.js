const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const outDir = path.join(rootDir, 'out');
const outZip = path.join(rootDir, 'out.zip');

console.log('[prepare-plesk-build] Starting Plesk build preparation...');

if (!fs.existsSync(distDir)) {
  console.error('[prepare-plesk-build] dist directory does not exist. Run npm run build first.');
  process.exit(1);
}

// 1. Clean & recreate out folder
if (fs.existsSync(outDir)) {
  fs.rmSync(outDir, { recursive: true, force: true });
}
fs.mkdirSync(outDir, { recursive: true });

// 2. Copy dist -> out
function copyRecursive(src, dest) {
  const stats = fs.statSync(src);
  if (stats.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const child of fs.readdirSync(src)) {
      copyRecursive(path.join(src, child), path.join(dest, child));
    }
  } else {
    fs.copyFileSync(src, dest);
  }
}
copyRecursive(distDir, outDir);
console.log('[prepare-plesk-build] Copied dist files into out/');

// 2a. Ensure public/assets/frames are copied to out/assets/frames
const framesSrc = path.join(rootDir, 'assets', 'frames');
const framesDest = path.join(outDir, 'assets', 'frames');
if (fs.existsSync(framesSrc)) {
  copyRecursive(framesSrc, framesDest);
  console.log('[prepare-plesk-build] Copied assets/frames into out/assets/frames');
}

// 2a2. Ensure assets/music are copied to out/assets/music
const musicSrc = path.join(rootDir, 'assets', 'music');
const musicDest = path.join(outDir, 'assets', 'music');
if (fs.existsSync(musicSrc)) {
  copyRecursive(musicSrc, musicDest);
  console.log('[prepare-plesk-build] Copied assets/music into out/assets/music');
}

// 2a3. Ensure certificate_logo.jpg is copied to out/assets/images (for web share & news-share.php OG image)
const shareLogoSrc = path.join(rootDir, 'assets', 'images', 'certificate_logo.jpg');
const shareLogoDestDir = path.join(outDir, 'assets', 'images');
if (fs.existsSync(shareLogoSrc)) {
  fs.mkdirSync(shareLogoDestDir, { recursive: true });
  fs.copyFileSync(shareLogoSrc, path.join(shareLogoDestDir, 'certificate_logo.jpg'));
  console.log('[prepare-plesk-build] Copied certificate_logo.jpg into out/assets/images');
}

// 2b. Ensure out/index.html has <base href="/" /> and root-absolute paths for deep route refreshes
const outIndexHtmlPath = path.join(outDir, 'index.html');
if (fs.existsSync(outIndexHtmlPath)) {
  let html = fs.readFileSync(outIndexHtmlPath, 'utf8');

  // Insert or update <base href="/" />
  const baseTag = '<base href="/" />';
  const baseMetaRe = /<base\s+[^>]*href=(["'])(.*?)\1[^>]*\/?>/i;
  if (baseMetaRe.test(html)) {
    html = html.replace(baseMetaRe, baseTag);
  } else {
    const charsetRe = /<meta\s+charset=(["']).*?\1\s*\/?>/i;
    if (charsetRe.test(html)) {
      html = html.replace(charsetRe, (tag) => `${tag}\n    ${baseTag}`);
    } else {
      html = html.replace(/<head(\s[^>]*)?>/i, (tag) => `${tag}\n    ${baseTag}`);
    }
  }

  // Enforce root-absolute asset paths
  html = html.replaceAll('"assets/', '"/assets/');
  html = html.replaceAll("'assets/", "'/assets/");
  html = html.replaceAll('"_expo/', '"/_expo/');
  html = html.replaceAll("'_expo/", "'/_expo/");
  html = html.replaceAll('"favicon.ico', '"/favicon.ico');
  html = html.replaceAll("'favicon.ico", "'/favicon.ico");
  html = html.replaceAll('src="./', 'src="/');
  html = html.replaceAll('href="./', 'href="/');
  html = html.replaceAll('"//_expo/', '"/_expo/');
  html = html.replaceAll('"//assets/', '"/assets/');

  fs.writeFileSync(outIndexHtmlPath, html, 'utf8');
  console.log('[prepare-plesk-build] Verified root-absolute paths and <base href="/" /> in out/index.html');
}

// 3. Write web.config for IIS Windows Plesk
const webConfigContent = `<?xml version="1.0" encoding="UTF-8"?>
<configuration>
  <system.webServer>
    <defaultDocument>
      <files>
        <clear />
        <add value="index.html" />
        <add value="index.php" />
      </files>
    </defaultDocument>

    <rewrite>
      <rules>
        <!-- Rule 1: Forward API calls to PHP proxy (Bypasses CORS without needing IIS ARR server-level proxy) -->
        <rule name="ApiProxy" stopProcessing="true">
          <match url="^api-proxy(/.*)?$" />
          <action type="Rewrite" url="api-proxy.php?__proxy_endpoint={R:1}" appendQueryString="true" />
        </rule>

        <!-- Rule 1a: News share link (OG tags + SPA) -->
        <rule name="NewsShare" stopProcessing="true">
          <match url="^(news|reel)/([0-9]+)/?$" />
          <action type="Rewrite" url="news-share.php" appendQueryString="true" />
        </rule>

        <!-- Rule 1b: Forward Storage media calls to PHP proxy -->
        <rule name="StorageProxy" stopProcessing="true">
          <match url="^storage-proxy(/.*)?$" />
          <action type="Rewrite" url="storage-proxy.php?__proxy_endpoint={R:1}" appendQueryString="true" />
        </rule>

        <!-- Rule 2: Exclude physical files and directories from SPA rewrite -->
        <rule name="StaticFiles" stopProcessing="true">
          <match url=".*" />
          <conditions logicalGrouping="MatchAny">
            <add input="{REQUEST_FILENAME}" matchType="IsFile" />
            <add input="{REQUEST_FILENAME}" matchType="IsDirectory" />
          </conditions>
          <action type="None" />
        </rule>

        <!-- Rule 3: Single Page Application (SPA) routing fallback to root /index.html -->
        <rule name="SPARoutes" stopProcessing="true">
          <match url=".*" />
          <action type="Rewrite" url="/index.html" />
        </rule>
      </rules>
    </rewrite>

    <staticContent>
      <!-- Ensure correct MIME types for modern web assets -->
      <remove fileExtension=".json" />
      <mimeMap fileExtension=".json" mimeType="application/json" />
      <remove fileExtension=".woff" />
      <mimeMap fileExtension=".woff" mimeType="font/woff" />
      <remove fileExtension=".woff2" />
      <mimeMap fileExtension=".woff2" mimeType="font/woff2" />
      <remove fileExtension=".ttf" />
      <mimeMap fileExtension=".ttf" mimeType="font/ttf" />
      <remove fileExtension=".webp" />
      <mimeMap fileExtension=".webp" mimeType="image/webp" />
      <remove fileExtension=".mp4" />
      <mimeMap fileExtension=".mp4" mimeType="video/mp4" />
      <remove fileExtension=".webm" />
      <mimeMap fileExtension=".webm" mimeType="video/webm" />
      <remove fileExtension=".m4a" />
      <mimeMap fileExtension=".m4a" mimeType="audio/mp4" />
      <remove fileExtension=".mp3" />
      <mimeMap fileExtension=".mp3" mimeType="audio/mpeg" />
    </staticContent>

    <httpProtocol>
      <customHeaders>
        <add name="X-Content-Type-Options" value="nosniff" />
      </customHeaders>
    </httpProtocol>
  </system.webServer>
</configuration>
`;
fs.writeFileSync(path.join(outDir, 'web.config'), webConfigContent, 'utf8');

// 4. Write api-proxy.php
const apiProxyContent = `<?php
/**
 * RTI News - API Reverse Proxy for Windows Plesk (IIS)
 * Handles /api-proxy/* requests and forwards them to https://189.72.144.238/api/api/*
 * Solves CORS issues seamlessly without requiring IIS ARR server configuration.
 */

error_reporting(0);
ini_set('display_errors', '0');
ini_set('upload_max_filesize', '50M');
ini_set('post_max_size', '50M');
ini_set('memory_limit', '256M');
ini_set('max_execution_time', '300');

$TARGET_BASE = 'https://189.72.144.238/api/api';

// CORS headers
header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, PUT, DELETE, PATCH, OPTIONS");
header("Access-Control-Allow-Headers: Authorization, Content-Type, Accept, X-Requested-With, Origin, X-HTTP-Method-Override");
header("Access-Control-Max-Age: 86400");

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
if (strtoupper($method) === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// 1. Resolve Endpoint
$requestUri = $_SERVER['REQUEST_URI'] ?? '';
$parsedUrl = parse_url($requestUri);
$path = $parsedUrl['path'] ?? '';
$queryString = $parsedUrl['query'] ?? '';

$endpoint = '';
if (isset($_GET['__proxy_endpoint']) && strlen(trim($_GET['__proxy_endpoint'])) > 0) {
    $endpoint = $_GET['__proxy_endpoint'];
} elseif (preg_match('#^/api-proxy(?:/(.*))?$#i', $path, $m)) {
    $endpoint = $m[1] ?? '';
} else {
    $endpoint = $path;
}

$endpoint = ltrim($endpoint, '/');
// Guard: prevent resolving to .php or api-proxy.php
if ($endpoint === '.php' || $endpoint === 'api-proxy.php') {
    $endpoint = '';
}
$targetUrl = rtrim($TARGET_BASE, '/') . ($endpoint !== '' ? '/' . $endpoint : '');

if (!empty($queryString)) {
    parse_str($queryString, $queryParams);
    unset($queryParams['__proxy_endpoint']);
    $rebuiltQuery = http_build_query($queryParams);
    if (!empty($rebuiltQuery)) {
        $targetUrl .= '?' . $rebuiltQuery;
    }
}

// 2. Init cURL
$ch = curl_init($targetUrl);
curl_setopt($ch, CURLOPT_CUSTOMREQUEST, $method);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_HEADER, true);
curl_setopt($ch, CURLOPT_FOLLOWLOCATION, false);
curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);
curl_setopt($ch, CURLOPT_SSL_VERIFYHOST, 0);
curl_setopt($ch, CURLOPT_TIMEOUT, 60);
curl_setopt($ch, CURLOPT_HTTP_VERSION, CURL_HTTP_VERSION_1_1);

// 3. Forward Incoming Headers
$requestHeaders = [];
if (function_exists('getallheaders')) {
    $allHeaders = getallheaders();
} else {
    $allHeaders = [];
    foreach ($_SERVER as $key => $val) {
        if (substr($key, 0, 5) === 'HTTP_') {
            $headerName = str_replace(' ', '-', ucwords(str_replace('_', ' ', strtolower(substr($key, 5)))));
            $allHeaders[$headerName] = $val;
        }
    }
}

// FastCGI / IIS Header Fixes:
if (!empty($_SERVER['CONTENT_TYPE']) && empty($allHeaders['Content-Type']) && empty($allHeaders['content-type'])) {
    $allHeaders['Content-Type'] = $_SERVER['CONTENT_TYPE'];
}
if (empty($allHeaders['Authorization']) && empty($allHeaders['authorization'])) {
    if (!empty($_SERVER['HTTP_AUTHORIZATION'])) {
        $allHeaders['Authorization'] = $_SERVER['HTTP_AUTHORIZATION'];
    } elseif (!empty($_SERVER['REDIRECT_HTTP_AUTHORIZATION'])) {
        $allHeaders['Authorization'] = $_SERVER['REDIRECT_HTTP_AUTHORIZATION'];
    }
}

$isMultipart = false;
$hasContentType = false;
foreach ($allHeaders as $name => $value) {
    $lower = strtolower($name);
    if (in_array($lower, ['host', 'content-length', 'expect', 'connection', 'transfer-encoding'])) {
        continue;
    }
    if ($lower === 'content-type') {
        $hasContentType = true;
        if (stripos($value, 'multipart/form-data') !== false) {
            $isMultipart = true;
            continue; // let cURL handle boundary
        }
    }
    $requestHeaders[] = "{$name}: {$value}";
}
// Disable Expect: 100-continue which causes IIS / WAF to 417 / 403
$requestHeaders[] = 'Expect:';

// 4. Forward Request Body
if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'])) {
    if ($isMultipart && (!empty($_POST) || !empty($_FILES))) {
        $postData = $_POST;
        foreach ($_FILES as $fileKey => $fileInfo) {
            if (is_array($fileInfo['name'])) {
                foreach ($fileInfo['name'] as $idx => $fname) {
                    if (!empty($fileInfo['tmp_name'][$idx])) {
                        $postData["{$fileKey}[{$idx}]"] = new CURLFile(
                            $fileInfo['tmp_name'][$idx],
                            $fileInfo['type'][$idx],
                            $fname
                        );
                    }
                }
            } else {
                if (!empty($fileInfo['tmp_name'])) {
                    $postData[$fileKey] = new CURLFile(
                        $fileInfo['tmp_name'],
                        $fileInfo['type'],
                        $fileInfo['name']
                    );
                }
            }
        }
        curl_setopt($ch, CURLOPT_POSTFIELDS, $postData);
    } else {
        $rawInput = file_get_contents('php://input');
        if ($rawInput !== false && strlen($rawInput) > 0) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $rawInput);
            $requestHeaders[] = 'Content-Length: ' . strlen($rawInput);
            if (!$hasContentType) {
                $requestHeaders[] = 'Content-Type: application/json';
            }
        }
    }
}

curl_setopt($ch, CURLOPT_HTTPHEADER, $requestHeaders);

// 5. Execute Request
$response = curl_exec($ch);

if (curl_errno($ch)) {
    http_response_code(502);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode([
        'error' => 'Proxy Error',
        'message' => curl_error($ch),
        'target' => $targetUrl
    ]);
    curl_close($ch);
    exit;
}

$headerSize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
$httpCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$headerContent = substr($response, 0, $headerSize);
$bodyContent = substr($response, $headerSize);

http_response_code($httpCode);

// 6. Forward Response Headers
$headersList = explode("\r\n", $headerContent);
foreach ($headersList as $hdr) {
    $hdrTrimmed = trim($hdr);
    if (empty($hdrTrimmed) || stripos($hdrTrimmed, 'HTTP/') === 0) continue;
    $lower = strtolower($hdrTrimmed);
    if (stripos($lower, 'transfer-encoding:') === 0) continue;
    if (stripos($lower, 'content-length:') === 0) continue;
    if (stripos($lower, 'connection:') === 0) continue;
    if (stripos($lower, 'access-control-') === 0) continue;
    if (stripos($lower, 'cache-control:') === 0) continue;
    if (stripos($lower, 'pragma:') === 0) continue;
    if (stripos($lower, 'etag:') === 0) continue;
    header($hdrTrimmed, false);
}

// API responses kabhi browser/CDN cache na karein — warna like/comment/follow refresh ke baad hi dikhte hain
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');

echo $bodyContent;
`;
fs.copyFileSync(path.join(rootDir, 'api-proxy.php'), path.join(outDir, 'api-proxy.php'));

// 4b. Write storage-proxy.php
const storageProxyContent = apiProxyContent.replace(
  "$TARGET_BASE = 'https://189.72.144.238/api/api';",
  "$TARGET_BASE = 'https://189.72.144.238/storage';"
).replace(
  "preg_match('#^/api-proxy(?:/(.*))?$#i'",
  "preg_match('#^/storage-proxy(?:/(.*))?$#i'"
);
fs.writeFileSync(path.join(outDir, 'storage-proxy.php'), storageProxyContent, 'utf8');

// 4b2. news-share.php (root me rakhi hai) -> out/ me copy (WhatsApp preview ke liye news OG tags)
const newsShareSrc = path.join(rootDir, 'news-share.php');
if (fs.existsSync(newsShareSrc)) {
  fs.copyFileSync(newsShareSrc, path.join(outDir, 'news-share.php'));
  console.log('[prepare-plesk-build] Copied news-share.php');
} else {
  console.warn('[prepare-plesk-build] news-share.php root me nahi mili — share link preview kaam nahi karega.');
}

// 4c. Write .htaccess for Apache / Nginx proxy environments on Plesk
const htaccessContent = `<IfModule mod_rewrite.c>
  RewriteEngine On
  RewriteBase /

  # Forward API calls to PHP proxy
  RewriteRule ^api-proxy(/.*)?$ api-proxy.php?__proxy_endpoint=$1 [QSA,L]
  # Forward Storage media calls to PHP proxy
  RewriteRule ^storage-proxy(/.*)?$ storage-proxy.php?__proxy_endpoint=$1 [QSA,L]
  # News share link: OG tags + SPA
  RewriteRule ^(news|reel)/([0-9]+)/?$ news-share.php [QSA,L]

  # Exclude existing physical files and directories from SPA rewrite
  RewriteCond %{REQUEST_FILENAME} -f [OR]
  RewriteCond %{REQUEST_FILENAME} -d
  RewriteRule ^ - [L]

  # Single Page Application (SPA) routing fallback to root /index.html
  RewriteRule ^ /index.html [L]
</IfModule>

# ✅ Speed: icon fonts / images browser me cache (dobara download nahi) + text files compress
<IfModule mod_headers.c>
  <FilesMatch "\\.(ttf|woff2?)$">
    Header set Cache-Control "public, max-age=31536000, immutable"
    Header set Access-Control-Allow-Origin "*"
  </FilesMatch>
  <FilesMatch "\\.(png|jpe?g|webp|gif|svg|ico)$">
    Header set Cache-Control "public, max-age=2592000"
  </FilesMatch>
</IfModule>
<IfModule mod_deflate.c>
  AddOutputFilterByType DEFLATE text/html text/css application/javascript application/json image/svg+xml font/ttf application/x-font-ttf
</IfModule>
`;
fs.writeFileSync(path.join(outDir, '.htaccess'), htaccessContent, 'utf8');

// 5. Create out.zip using PowerShell
try {
  if (fs.existsSync(outZip)) fs.unlinkSync(outZip);
  execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${outDir}\\\\*' -DestinationPath '${outZip}' -Force"`);
  console.log('[prepare-plesk-build] Created out.zip successfully.');
} catch (e) {
  console.warn('[prepare-plesk-build] Could not create zip archive automatically:', e.message);
}

console.log('[prepare-plesk-build] Finished successfully. Target folder: "out" and archive: "out.zip"');
