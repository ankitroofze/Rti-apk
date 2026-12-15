<?php
/**
 * RTI News - API Reverse Proxy for Production (Plesk / IIS / Apache / Nginx)
 * Handles /api-proxy/* requests and forwards them to the UAT API.
 * Solves CORS issues seamlessly without requiring IIS ARR or Nginx reverse proxy configuration.
 *
 * ✅ FIX (video upload): pehle agar video PHP ki upload_max_filesize / post_max_size se badi hoti thi to
 * $_FILES me tmp_name khali aata tha aur ye proxy us file ko CHUPCHAP skip karke baaki fields (media_type=2)
 * forward kar deta tha => backend ko file_keys: [] milta tha aur DB me media NULL bunta tha.
 * Ab aisi request ko forward hi nahi karte — saaf 413 JSON error wapas dete hain.
 * (ini_set se upload_max_filesize / post_max_size runtime par change nahi hote — .user.ini ya Plesk PHP Settings use karo.)
 */

error_reporting(0);
ini_set('display_errors', '0');
// ⚠️ upload_max_filesize / post_max_size yahan ini_set se kaam NAHI karte (PHP_INI_PERDIR). Neeche wali lines sirf dikhaave ki hain;
// asli limit .user.ini ya Plesk > Domains > PHP Settings se badlo.
ini_set('upload_max_filesize', '64M');
ini_set('post_max_size', '64M');
ini_set('memory_limit', '256M');
ini_set('max_execution_time', '300');

// $TARGET_BASE = 'http://127.0.0.1:8001/api';
$TARGET_BASE = rtrim(getenv('RTI_API_URL') ?: 'https://uatapi.bhartiyamahitiadhikar.com/api', '/');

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

// ── helpers ──────────────────────────────────────────────
function proxy_ini_to_bytes($val) {
    $val = trim((string)$val);
    if ($val === '') return 0;
    $last = strtolower(substr($val, -1));
    $num = (float)$val;
    switch ($last) {
        case 'g': $num *= 1024;
        // no break
        case 'm': $num *= 1024;
        // no break
        case 'k': $num *= 1024;
    }
    return (int)$num;
}

function proxy_fail($code, $message, $extra = []) {
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(array_merge([
        'error' => 'Proxy Error',
        'message' => $message,
    ], $extra));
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
curl_setopt($ch, CURLOPT_TIMEOUT, 300);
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
    } elseif (!empty($_SERVER['AUTHORIZATION'])) {
        $allHeaders['Authorization'] = $_SERVER['AUTHORIZATION'];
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

// 3b. ✅ UPLOAD GUARD — file chupchap drop hone se pehle hi rok do
if ($isMultipart && !in_array($method, ['GET', 'HEAD', 'OPTIONS'])) {
    $contentLength = (int)($_SERVER['CONTENT_LENGTH'] ?? 0);
    $postMax = proxy_ini_to_bytes(ini_get('post_max_size'));
    $uploadMax = proxy_ini_to_bytes(ini_get('upload_max_filesize'));
    $limits = [
        'post_max_size' => ini_get('post_max_size'),
        'upload_max_filesize' => ini_get('upload_max_filesize'),
        'content_length' => $contentLength,
    ];

    // Poori request post_max_size se badi: PHP $_POST aur $_FILES dono khali kar deta hai
    if ($contentLength > 0 && empty($_POST) && empty($_FILES)) {
        proxy_fail(413, 'Upload is too large for the server (post_max_size = ' . ini_get('post_max_size') . '). Please upload a smaller file.', $limits);
    }

    // Koi file upload error ke saath aayi (jaise UPLOAD_ERR_INI_SIZE = 1) — tmp_name khali hota hai
    foreach ($_FILES as $fileKey => $fileInfo) {
        $errors = is_array($fileInfo['error']) ? $fileInfo['error'] : [$fileInfo['error']];
        foreach ($errors as $err) {
            if ($err === UPLOAD_ERR_OK || $err === UPLOAD_ERR_NO_FILE) continue;
            if ($err === UPLOAD_ERR_INI_SIZE || $err === UPLOAD_ERR_FORM_SIZE) {
                proxy_fail(413, 'This file is larger than the server upload limit (upload_max_filesize = ' . ini_get('upload_max_filesize') . '). Please upload a smaller file.', array_merge($limits, ['field' => $fileKey, 'upload_error' => $err]));
            }
            proxy_fail(500, 'Server could not receive the uploaded file (upload error code ' . $err . ').', array_merge($limits, ['field' => $fileKey, 'upload_error' => $err]));
        }
    }
}

// 4. Forward Request Body
if (!in_array($method, ['GET', 'HEAD', 'OPTIONS'])) {
    if ($isMultipart && (!empty($_POST) || !empty($_FILES))) {
        $postData = $_POST;
        if (!empty($postData['quantity']) && empty($postData['qty'])) {
            $postData['qty'] = $postData['quantity'];
        }
        if (!empty($postData['qty']) && empty($postData['quantity'])) {
            $postData['quantity'] = $postData['qty'];
        }
        if (!empty($postData['quantity']) && empty($postData['order_qty'])) {
            $postData['order_qty'] = $postData['quantity'];
        }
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
            $decodedJson = json_decode($rawInput, true);
            if (is_array($decodedJson)) {
                $qVal = $decodedJson['quantity'] ?? $decodedJson['qty'] ?? $decodedJson['order_qty'] ?? null;
                if ($qVal !== null) {
                    $decodedJson['qty'] = (string)$qVal;
                    $decodedJson['quantity'] = (string)$qVal;
                    $decodedJson['order_qty'] = (string)$qVal;
                    $rawInput = json_encode($decodedJson);
                }
            }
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

$rawHeaders = substr($response, 0, $headerSize);
$body = substr($response, $headerSize);

http_response_code($httpCode);

// Forward response headers
$headerLines = explode("\r\n", $rawHeaders);
foreach ($headerLines as $line) {
    if (empty($line) || stripos($line, 'HTTP/') === 0) continue;
    $lower = strtolower($line);
    if (stripos($lower, 'transfer-encoding:') === 0 ||
        stripos($lower, 'content-length:') === 0 ||
        stripos($lower, 'connection:') === 0 ||
        stripos($lower, 'access-control-') === 0 ||
        stripos($lower, 'cache-control:') === 0 ||
        stripos($lower, 'pragma:') === 0 ||
        stripos($lower, 'etag:') === 0) {
        continue;
    }
    header($line, false);
}

// Ensure browser never caches dynamic API responses
header("Cache-Control: no-cache, no-store, must-revalidate");
header("Pragma: no-cache");
header("Expires: 0");

// Ensure quantity/qty is always present in ecom-enquiries response
if (stripos($endpoint, 'ecom-enquiries') !== false && !empty($body)) {
    $respJson = json_decode($body, true);
    if (is_array($respJson)) {
        $sentQty = $_POST['quantity'] ?? $_POST['qty'] ?? $_POST['order_qty'] ?? null;
        if ($sentQty === null && !empty($rawInput)) {
            $inJson = json_decode($rawInput, true);
            $sentQty = $inJson['quantity'] ?? $inJson['qty'] ?? $inJson['order_qty'] ?? null;
        }
        if ($sentQty !== null) {
            if (isset($respJson['data']) && is_array($respJson['data'])) {
                if (empty($respJson['data']['qty'])) $respJson['data']['qty'] = (string)$sentQty;
                if (empty($respJson['data']['quantity'])) $respJson['data']['quantity'] = (string)$sentQty;
                if (empty($respJson['data']['order_qty'])) $respJson['data']['order_qty'] = (string)$sentQty;
            }
            if (isset($respJson['enquiry']) && is_array($respJson['enquiry'])) {
                if (empty($respJson['enquiry']['qty'])) $respJson['enquiry']['qty'] = (string)$sentQty;
                if (empty($respJson['enquiry']['quantity'])) $respJson['enquiry']['quantity'] = (string)$sentQty;
                if (empty($respJson['enquiry']['order_qty'])) $respJson['enquiry']['order_qty'] = (string)$sentQty;
            }
            if (empty($respJson['qty'])) $respJson['qty'] = (string)$sentQty;
            if (empty($respJson['quantity'])) $respJson['quantity'] = (string)$sentQty;
            $body = json_encode($respJson);
        }
    }
}

echo $body;
