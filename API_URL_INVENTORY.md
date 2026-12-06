# RTI APK API and URL inventory

This workspace inventory contains **133 API method and path entries**, **76 app routes**, **29 alias rules**, and **134 absolute URL references**. These counts describe references in the checkout, including documented endpoints and fallbacks. The server can also supply URLs at runtime.

## Base URLs and hosting

| Use | URL | Source |
|---|---|---|
| Web API | `/api-proxy` | [AuthApi.js](auth/ClientAPI/AuthApi.js#L19) |
| Web media proxy | `/storage-proxy` | [vercel.json](vercel.json) |
| Native API in local public configuration | `https://demo.bhartiyamahitiadhikar.com/api/api` | `.env` public API setting |
| PHP proxy target in this checkout | `https://demo.bhartiyamahitiadhikar.com/api/api` | [api-proxy.php](api-proxy.php#L15) |
| Vercel, generated Plesk proxy and native fallback | `https://189.72.144.238/api/api` | [vercel.json](vercel.json), [prepare-plesk-build.js](scripts/prepare-plesk-build.js#L195), [AuthApi.js](auth/ClientAPI/AuthApi.js#L18) |
| Website and share links | `https://rtinews.in`, `https://www.rtinews.in` | [linkingConfig.js](navigation/linkingConfig.js#L5) |
| Mobile app deep-link scheme | `rtinews://` | [app.json](app.json#L5) |
| Static member verification page | `/verify.html` | [public/verify.html](public/verify.html) |

### Profile and e-paper examples

- `GET /api-proxy/users/followers?user_id=174` and `GET /api-proxy/users/following?user_id=174` request the viewed account’s lists. Without `user_id`, they request the signed-in account’s lists.
- `GET /api-proxy/newspapers` and `GET /api-proxy/newspapers/{id}` serve `/newspapers` and `/epaper`. The list accepts `?date=YYYY-MM-DD`. The PDF opens from the returned `pdf_url`. The `/newspaper` route opens the editor.

## API endpoints

Paths are relative to the configured API base. Braces mark parameters. [API_ENDPOINTS.md](API_ENDPOINTS.md) provides documented payloads and authentication. Fallback availability depends on deployment.

| Method | Path | Source |
|---|---|---|
| `POST` | `/account` | [API_ENDPOINTS.md:126](API_ENDPOINTS.md#L126), [auth/ClientAPI/AuthApi.js:808](auth/ClientAPI/AuthApi.js#L808) |
| `POST` | `/account/reactivate` | [API_ENDPOINTS.md:31](API_ENDPOINTS.md#L31), [auth/ClientAPI/AuthApi.js:856](auth/ClientAPI/AuthApi.js#L856) |
| `GET` | `/admin-rti/ecom-enquiries` | [API_ENDPOINTS.md:206](API_ENDPOINTS.md#L206), [auth/ClientAPI/AuthApi.js:3806](auth/ClientAPI/AuthApi.js#L3806) |
| `PATCH` | `/admin-rti/ecom-enquiries/{id}/status` | [auth/ClientAPI/AuthApi.js:3823](auth/ClientAPI/AuthApi.js#L3823) |
| `POST` | `/admin-rti/ecom-enquiries/{id}/status` | [API_ENDPOINTS.md:207](API_ENDPOINTS.md#L207), [auth/ClientAPI/AuthApi.js:3832](auth/ClientAPI/AuthApi.js#L3832) |
| `GET` | `/ads-details` | [API_ENDPOINTS.md:76](API_ENDPOINTS.md#L76), [auth/ClientAPI/AuthApi.js:3269](auth/ClientAPI/AuthApi.js#L3269) |
| `POST` | `/ads-details` | [API_ENDPOINTS.md:182](API_ENDPOINTS.md#L182), [auth/ClientAPI/AuthApi.js:3447](auth/ClientAPI/AuthApi.js#L3447) |
| `DELETE` | `/ads-details/{id}` | [API_ENDPOINTS.md:184](API_ENDPOINTS.md#L184), [auth/ClientAPI/AuthApi.js:3596](auth/ClientAPI/AuthApi.js#L3596) |
| `GET` | `/ads-details/{id}` | [API_ENDPOINTS.md:77](API_ENDPOINTS.md#L77), [auth/ClientAPI/AuthApi.js:3334](auth/ClientAPI/AuthApi.js#L3334) |
| `POST` | `/ads-details/{id}` | [auth/ClientAPI/AuthApi.js:3537](auth/ClientAPI/AuthApi.js#L3537), [auth/ClientAPI/AuthApi.js:3546](auth/ClientAPI/AuthApi.js#L3546), [auth/ClientAPI/AuthApi.js:3589](auth/ClientAPI/AuthApi.js#L3589) |
| `GET` | `/ads-views` | [API_ENDPOINTS.md:185](API_ENDPOINTS.md#L185), [auth/ClientAPI/AuthApi.js:3666](auth/ClientAPI/AuthApi.js#L3666) |
| `POST` | `/ads-views` | [API_ENDPOINTS.md:78](API_ENDPOINTS.md#L78), [auth/ClientAPI/AuthApi.js:3619](auth/ClientAPI/AuthApi.js#L3619) |
| `GET` | `/ads-views/{adsId}` | [API_ENDPOINTS.md:186](API_ENDPOINTS.md#L186), [auth/ClientAPI/AuthApi.js:3650](auth/ClientAPI/AuthApi.js#L3650) |
| `POST` | `/comment-replies/{numericParentReplyId}/replies` | [auth/ClientAPI/AuthApi.js:2788](auth/ClientAPI/AuthApi.js#L2788) |
| `DELETE` | `/comment-replies/{replyId}` | [API_ENDPOINTS.md:155](API_ENDPOINTS.md#L155), [auth/ClientAPI/AuthApi.js:2852](auth/ClientAPI/AuthApi.js#L2852) |
| `POST` | `/comment-replies/{replyId}` | [API_ENDPOINTS.md:154](API_ENDPOINTS.md#L154), [auth/ClientAPI/AuthApi.js:2822](auth/ClientAPI/AuthApi.js#L2822), [auth/ClientAPI/AuthApi.js:2827](auth/ClientAPI/AuthApi.js#L2827), [auth/ClientAPI/AuthApi.js:2854](auth/ClientAPI/AuthApi.js#L2854) |
| `PUT` | `/comment-replies/{replyId}` | [auth/ClientAPI/AuthApi.js:2824](auth/ClientAPI/AuthApi.js#L2824) |
| `POST` | `/comment-replies/{replyId}/delete` | [auth/ClientAPI/AuthApi.js:2857](auth/ClientAPI/AuthApi.js#L2857) |
| `POST` | `/comment-replies/{replyId}/edit` | [auth/ClientAPI/AuthApi.js:2830](auth/ClientAPI/AuthApi.js#L2830) |
| `POST` | `/comment-replies/{replyId}/like` | [API_ENDPOINTS.md:156](API_ENDPOINTS.md#L156), [auth/ClientAPI/AuthApi.js:2874](auth/ClientAPI/AuthApi.js#L2874) |
| `POST` | `/comments` | [API_ENDPOINTS.md:149](API_ENDPOINTS.md#L149), [auth/ClientAPI/AuthApi.js:2512](auth/ClientAPI/AuthApi.js#L2512) |
| `DELETE` | `/comments/{commentId}` | [auth/ClientAPI/AuthApi.js:2606](auth/ClientAPI/AuthApi.js#L2606) |
| `POST` | `/comments/{commentId}` | [API_ENDPOINTS.md:150](API_ENDPOINTS.md#L150), [auth/ClientAPI/AuthApi.js:2569](auth/ClientAPI/AuthApi.js#L2569), [auth/ClientAPI/AuthApi.js:2586](auth/ClientAPI/AuthApi.js#L2586), [auth/ClientAPI/AuthApi.js:2712](auth/ClientAPI/AuthApi.js#L2712) |
| `PUT` | `/comments/{commentId}` | [auth/ClientAPI/AuthApi.js:2715](auth/ClientAPI/AuthApi.js#L2715) |
| `POST` | `/comments/{commentId}/delete` | [auth/ClientAPI/AuthApi.js:2620](auth/ClientAPI/AuthApi.js#L2620) |
| `POST` | `/comments/{commentId}/edit` | [auth/ClientAPI/AuthApi.js:2723](auth/ClientAPI/AuthApi.js#L2723) |
| `POST` | `/comments/{commentId}/like` | [API_ENDPOINTS.md:152](API_ENDPOINTS.md#L152), [auth/ClientAPI/AuthApi.js:2746](auth/ClientAPI/AuthApi.js#L2746) |
| `GET` | `/comments/{commentId}/replies` | [API_ENDPOINTS.md:68](API_ENDPOINTS.md#L68), [auth/ClientAPI/AuthApi.js:2759](auth/ClientAPI/AuthApi.js#L2759) |
| `POST` | `/comments/{commentId}/replies` | [API_ENDPOINTS.md:153](API_ENDPOINTS.md#L153), [auth/ClientAPI/AuthApi.js:2792](auth/ClientAPI/AuthApi.js#L2792) |
| `GET` | `/comments/{newsId}` | [API_ENDPOINTS.md:66](API_ENDPOINTS.md#L66), [auth/ClientAPI/AuthApi.js:2469](auth/ClientAPI/AuthApi.js#L2469) |
| `GET` | `/comments/{newsId}/detailed` | [API_ENDPOINTS.md:67](API_ENDPOINTS.md#L67), [auth/ClientAPI/AuthApi.js:2675](auth/ClientAPI/AuthApi.js#L2675) |
| `POST` | `/counts` | [API_ENDPOINTS.md:56](API_ENDPOINTS.md#L56), [auth/ClientAPI/AuthApi.js:3636](auth/ClientAPI/AuthApi.js#L3636) |
| `DELETE` | `/device-tokens` | [API_ENDPOINTS.md:275](API_ENDPOINTS.md#L275), [auth/ClientAPI/AuthApi.js:2292](auth/ClientAPI/AuthApi.js#L2292) |
| `POST` | `/device-tokens` | [API_ENDPOINTS.md:274](API_ENDPOINTS.md#L274), [auth/ClientAPI/AuthApi.js:2271](auth/ClientAPI/AuthApi.js#L2271) |
| `GET` | `/ecom-details` | [API_ENDPOINTS.md:86](API_ENDPOINTS.md#L86), [auth/ClientAPI/AuthApi.js:3970](auth/ClientAPI/AuthApi.js#L3970), [auth/ClientAPI/AuthApi.js:3974](auth/ClientAPI/AuthApi.js#L3974) |
| `POST` | `/ecom-details` | [API_ENDPOINTS.md:194](API_ENDPOINTS.md#L194), [auth/ClientAPI/AuthApi.js:4131](auth/ClientAPI/AuthApi.js#L4131) |
| `GET` | `/ecom-details{sep}` | [auth/ClientAPI/AuthApi.js:3970](auth/ClientAPI/AuthApi.js#L3970), [auth/ClientAPI/AuthApi.js:3974](auth/ClientAPI/AuthApi.js#L3974) |
| `DELETE` | `/ecom-details/{id}` | [API_ENDPOINTS.md:198](API_ENDPOINTS.md#L198), [auth/ClientAPI/AuthApi.js:4270](auth/ClientAPI/AuthApi.js#L4270) |
| `GET` | `/ecom-details/{id}` | [API_ENDPOINTS.md:87](API_ENDPOINTS.md#L87), [auth/ClientAPI/AuthApi.js:4070](auth/ClientAPI/AuthApi.js#L4070), [auth/ClientAPI/AuthApi.js:4072](auth/ClientAPI/AuthApi.js#L4072) |
| `POST` | `/ecom-details/{id}` | [API_ENDPOINTS.md:195](API_ENDPOINTS.md#L195), [auth/ClientAPI/AuthApi.js:4189](auth/ClientAPI/AuthApi.js#L4189), [auth/ClientAPI/AuthApi.js:4220](auth/ClientAPI/AuthApi.js#L4220), [auth/ClientAPI/AuthApi.js:4246](auth/ClientAPI/AuthApi.js#L4246) |
| `GET` | `/ecom-enquiries` | [API_ENDPOINTS.md:199](API_ENDPOINTS.md#L199), [auth/ClientAPI/AuthApi.js:3683](auth/ClientAPI/AuthApi.js#L3683) |
| `POST` | `/ecom-enquiries` | [API_ENDPOINTS.md:88](API_ENDPOINTS.md#L88), [auth/ClientAPI/AuthApi.js:3753](auth/ClientAPI/AuthApi.js#L3753) |
| `DELETE` | `/ecom-enquiries/{id}` | [API_ENDPOINTS.md:203](API_ENDPOINTS.md#L203), [auth/ClientAPI/AuthApi.js:3890](auth/ClientAPI/AuthApi.js#L3890) |
| `GET` | `/ecom-enquiries/{id}` | [API_ENDPOINTS.md:201](API_ENDPOINTS.md#L201), [auth/ClientAPI/AuthApi.js:3730](auth/ClientAPI/AuthApi.js#L3730) |
| `POST` | `/ecom-enquiries/{id}` | [auth/ClientAPI/AuthApi.js:3782](auth/ClientAPI/AuthApi.js#L3782), [auth/ClientAPI/AuthApi.js:3861](auth/ClientAPI/AuthApi.js#L3861) |
| `PUT` | `/ecom-enquiries/{id}` | [auth/ClientAPI/AuthApi.js:3858](auth/ClientAPI/AuthApi.js#L3858) |
| `GET` | `/ecom-enquiries/received` | [API_ENDPOINTS.md:200](API_ENDPOINTS.md#L200), [auth/ClientAPI/AuthApi.js:3702](auth/ClientAPI/AuthApi.js#L3702) |
| `GET` | `/ecom-subscriptions` | [API_ENDPOINTS.md:204](API_ENDPOINTS.md#L204), [auth/ClientAPI/AuthApi.js:3917](auth/ClientAPI/AuthApi.js#L3917) |
| `POST` | `/ecom-subscriptions/purchase` | [API_ENDPOINTS.md:205](API_ENDPOINTS.md#L205), [auth/ClientAPI/AuthApi.js:1721](auth/ClientAPI/AuthApi.js#L1721) |
| `GET` | `/feeds` | [API_ENDPOINTS.md:53](API_ENDPOINTS.md#L53), [auth/ClientAPI/AuthApi.js:2938](auth/ClientAPI/AuthApi.js#L2938) |
| `POST` | `/forgot-password/request-otp` | [API_ENDPOINTS.md:34](API_ENDPOINTS.md#L34), [auth/ClientAPI/AuthApi.js:913](auth/ClientAPI/AuthApi.js#L913) |
| `POST` | `/forgot-password/reset-password` | [API_ENDPOINTS.md:36](API_ENDPOINTS.md#L36), [auth/ClientAPI/AuthApi.js:1040](auth/ClientAPI/AuthApi.js#L1040) |
| `POST` | `/forgot-password/verify-otp` | [API_ENDPOINTS.md:35](API_ENDPOINTS.md#L35), [auth/ClientAPI/AuthApi.js:941](auth/ClientAPI/AuthApi.js#L941) |
| `GET` | `/id-cards` | [API_ENDPOINTS.md:173](API_ENDPOINTS.md#L173), [auth/ClientAPI/AuthApi.js:1638](auth/ClientAPI/AuthApi.js#L1638) |
| `POST` | `/id-cards` | [API_ENDPOINTS.md:174](API_ENDPOINTS.md#L174), [auth/ClientAPI/AuthApi.js:1659](auth/ClientAPI/AuthApi.js#L1659) |
| `GET` | `/id-cards/verify/{token}` | [API_ENDPOINTS.md:44](API_ENDPOINTS.md#L44), [screens/IdCardVerifyScreen.js:37](screens/IdCardVerifyScreen.js#L37), [public/verify.html:279](public/verify.html#L279) |
| `POST` | `/likes` | [API_ENDPOINTS.md:147](API_ENDPOINTS.md#L147), [auth/ClientAPI/AuthApi.js:2374](auth/ClientAPI/AuthApi.js#L2374), [auth/ClientAPI/AuthApi.js:2377](auth/ClientAPI/AuthApi.js#L2377), [auth/ClientAPI/AuthApi.js:2421](auth/ClientAPI/AuthApi.js#L2421) |
| `DELETE` | `/likes/{newsId}` | [API_ENDPOINTS.md:148](API_ENDPOINTS.md#L148), [auth/ClientAPI/AuthApi.js:2404](auth/ClientAPI/AuthApi.js#L2404) |
| `POST` | `/login` | [API_ENDPOINTS.md:30](API_ENDPOINTS.md#L30), [auth/ClientAPI/AuthApi.js:746](auth/ClientAPI/AuthApi.js#L746) |
| `GET` | `/my-news` | [API_ENDPOINTS.md:138](API_ENDPOINTS.md#L138), [auth/ClientAPI/AuthApi.js:4292](auth/ClientAPI/AuthApi.js#L4292) |
| `GET` | `/my-news/{id}` | [API_ENDPOINTS.md:139](API_ENDPOINTS.md#L139), [auth/ClientAPI/AuthApi.js:4305](auth/ClientAPI/AuthApi.js#L4305) |
| `GET` | `/my-quiz-subscriptions` | [API_ENDPOINTS.md:260](API_ENDPOINTS.md#L260), [auth/ClientAPI/AuthApi.js:2012](auth/ClientAPI/AuthApi.js#L2012) |
| `GET` | `/my-role-subscriptions` | [API_ENDPOINTS.md:218](API_ENDPOINTS.md#L218), [auth/ClientAPI/AuthApi.js:1588](auth/ClientAPI/AuthApi.js#L1588) |
| `GET` | `/my-subscriptions` | [API_ENDPOINTS.md:219](API_ENDPOINTS.md#L219), [auth/ClientAPI/AuthApi.js:1611](auth/ClientAPI/AuthApi.js#L1611) |
| `GET` | `/news` | [API_ENDPOINTS.md:52](API_ENDPOINTS.md#L52), [auth/ClientAPI/AuthApi.js:2894](auth/ClientAPI/AuthApi.js#L2894) |
| `POST` | `/news` | [API_ENDPOINTS.md:134](API_ENDPOINTS.md#L134), [auth/ClientAPI/AuthApi.js:2206](auth/ClientAPI/AuthApi.js#L2206) |
| `DELETE` | `/news/{id}` | [API_ENDPOINTS.md:136](API_ENDPOINTS.md#L136), [auth/ClientAPI/AuthApi.js:3203](auth/ClientAPI/AuthApi.js#L3203) |
| `GET` | `/news/{id}` | [API_ENDPOINTS.md:54](API_ENDPOINTS.md#L54), [auth/ClientAPI/AuthApi.js:2991](auth/ClientAPI/AuthApi.js#L2991) |
| `POST` | `/news/{id}/share` | [API_ENDPOINTS.md:55](API_ENDPOINTS.md#L55), [auth/ClientAPI/AuthApi.js:2971](auth/ClientAPI/AuthApi.js#L2971) |
| `POST` | `/news/{id}/status` | [API_ENDPOINTS.md:137](API_ENDPOINTS.md#L137), [auth/ClientAPI/AuthApi.js:3138](auth/ClientAPI/AuthApi.js#L3138) |
| `POST` | `/news/{newsId}` | [auth/ClientAPI/AuthApi.js:3095](auth/ClientAPI/AuthApi.js#L3095), [auth/ClientAPI/AuthApi.js:3175](auth/ClientAPI/AuthApi.js#L3175) |
| `POST` | `/news/{newsId}/delete` | [auth/ClientAPI/AuthApi.js:3187](auth/ClientAPI/AuthApi.js#L3187) |
| `POST` | `/news/{newsId}/report` | [API_ENDPOINTS.md:164](API_ENDPOINTS.md#L164) |
| `GET` | `/newspapers` | [API_ENDPOINTS.md:57](API_ENDPOINTS.md#L57), [auth/ClientAPI/AuthApi.js:3303](auth/ClientAPI/AuthApi.js#L3303) |
| `GET` | `/newspapers/{id}` | [API_ENDPOINTS.md:58](API_ENDPOINTS.md#L58), [auth/ClientAPI/AuthApi.js:3319](auth/ClientAPI/AuthApi.js#L3319) |
| `GET` | `/notifications` | [API_ENDPOINTS.md:269](API_ENDPOINTS.md#L269), [auth/ClientAPI/AuthApi.js:2304](auth/ClientAPI/AuthApi.js#L2304) |
| `DELETE` | `/notifications/{id}` | [API_ENDPOINTS.md:273](API_ENDPOINTS.md#L273), [auth/ClientAPI/AuthApi.js:2346](auth/ClientAPI/AuthApi.js#L2346) |
| `POST` | `/notifications/{id}/read` | [API_ENDPOINTS.md:271](API_ENDPOINTS.md#L271), [auth/ClientAPI/AuthApi.js:2334](auth/ClientAPI/AuthApi.js#L2334) |
| `POST` | `/notifications/read-all` | [API_ENDPOINTS.md:272](API_ENDPOINTS.md#L272), [auth/ClientAPI/AuthApi.js:2340](auth/ClientAPI/AuthApi.js#L2340) |
| `GET` | `/notifications/unread-count` | [API_ENDPOINTS.md:270](API_ENDPOINTS.md#L270), [auth/ClientAPI/AuthApi.js:2323](auth/ClientAPI/AuthApi.js#L2323) |
| `GET` | `/payment-history` | [API_ENDPOINTS.md:230](API_ENDPOINTS.md#L230), [auth/ClientAPI/AuthApi.js:2065](auth/ClientAPI/AuthApi.js#L2065) |
| `POST` | `/payment/send-invoice` | [API_ENDPOINTS.md:231](API_ENDPOINTS.md#L231), [auth/ClientAPI/AuthApi.js:2091](auth/ClientAPI/AuthApi.js#L2091) |
| `GET` | `/profile` | [API_ENDPOINTS.md:121](API_ENDPOINTS.md#L121), [auth/ClientAPI/AuthApi.js:1161](auth/ClientAPI/AuthApi.js#L1161) |
| `POST` | `/profile` | [API_ENDPOINTS.md:122](API_ENDPOINTS.md#L122), [auth/ClientAPI/AuthApi.js:1213](auth/ClientAPI/AuthApi.js#L1213), [auth/ClientAPI/AuthApi.js:1325](auth/ClientAPI/AuthApi.js#L1325) |
| `GET` | `/profile/{id}` | [API_ENDPOINTS.md:106](API_ENDPOINTS.md#L106), [auth/ClientAPI/AuthApi.js:1176](auth/ClientAPI/AuthApi.js#L1176), [public/verify.html:131](public/verify.html#L131) |
| `POST` | `/profile/image` | [API_ENDPOINTS.md:123](API_ENDPOINTS.md#L123), [auth/ClientAPI/AuthApi.js:1257](auth/ClientAPI/AuthApi.js#L1257) |
| `GET` | `/quiz-subscription-plans` | [API_ENDPOINTS.md:98](API_ENDPOINTS.md#L98), [auth/ClientAPI/AuthApi.js:1935](auth/ClientAPI/AuthApi.js#L1935) |
| `POST` | `/quiz-subscriptions/payment/failed` | [API_ENDPOINTS.md:261](API_ENDPOINTS.md#L261), [auth/ClientAPI/AuthApi.js:2032](auth/ClientAPI/AuthApi.js#L2032) |
| `POST` | `/quiz-subscriptions/payment/verify` | [API_ENDPOINTS.md:259](API_ENDPOINTS.md#L259), [auth/ClientAPI/AuthApi.js:1988](auth/ClientAPI/AuthApi.js#L1988) |
| `POST` | `/quiz-subscriptions/purchase` | [API_ENDPOINTS.md:258](API_ENDPOINTS.md#L258), [auth/ClientAPI/AuthApi.js:1959](auth/ClientAPI/AuthApi.js#L1959) |
| `GET` | `/quiz-types/{type}` | [API_ENDPOINTS.md:253](API_ENDPOINTS.md#L253), [auth/ClientAPI/AuthApi.js:1795](auth/ClientAPI/AuthApi.js#L1795) |
| `GET` | `/quiz/history` | [API_ENDPOINTS.md:257](API_ENDPOINTS.md#L257), [auth/ClientAPI/AuthApi.js:1839](auth/ClientAPI/AuthApi.js#L1839) |
| `GET` | `/quiz/result/{attemptId}` | [API_ENDPOINTS.md:256](API_ENDPOINTS.md#L256), [auth/ClientAPI/AuthApi.js:1914](auth/ClientAPI/AuthApi.js#L1914) |
| `POST` | `/quiz/start` | [API_ENDPOINTS.md:254](API_ENDPOINTS.md#L254), [auth/ClientAPI/AuthApi.js:1875](auth/ClientAPI/AuthApi.js#L1875) |
| `POST` | `/quiz/submit` | [API_ENDPOINTS.md:255](API_ENDPOINTS.md#L255), [auth/ClientAPI/AuthApi.js:1899](auth/ClientAPI/AuthApi.js#L1899) |
| `GET` | `/referral` | [API_ENDPOINTS.md:245](API_ENDPOINTS.md#L245), [auth/ClientAPI/AuthApi.js:1363](auth/ClientAPI/AuthApi.js#L1363) |
| `POST` | `/register` | [API_ENDPOINTS.md:29](API_ENDPOINTS.md#L29), [auth/ClientAPI/AuthApi.js:690](auth/ClientAPI/AuthApi.js#L690) |
| `POST` | `/register/request-otp` | [API_ENDPOINTS.md:32](API_ENDPOINTS.md#L32), [auth/ClientAPI/AuthApi.js:975](auth/ClientAPI/AuthApi.js#L975) |
| `POST` | `/register/verify-otp` | [API_ENDPOINTS.md:33](API_ENDPOINTS.md#L33), [auth/ClientAPI/AuthApi.js:1007](auth/ClientAPI/AuthApi.js#L1007) |
| `GET` | `/role-subscription-plans` | [API_ENDPOINTS.md:96](API_ENDPOINTS.md#L96), [auth/ClientAPI/AuthApi.js:1528](auth/ClientAPI/AuthApi.js#L1528), [auth/ClientAPI/AuthApi.js:1539](auth/ClientAPI/AuthApi.js#L1539) |
| `POST` | `/role-subscriptions/payment/failed` | [API_ENDPOINTS.md:217](API_ENDPOINTS.md#L217), [auth/ClientAPI/AuthApi.js:1493](auth/ClientAPI/AuthApi.js#L1493) |
| `POST` | `/role-subscriptions/payment/verify` | [API_ENDPOINTS.md:216](API_ENDPOINTS.md#L216), [auth/ClientAPI/AuthApi.js:1458](auth/ClientAPI/AuthApi.js#L1458) |
| `POST` | `/role-subscriptions/purchase` | [API_ENDPOINTS.md:215](API_ENDPOINTS.md#L215), [auth/ClientAPI/AuthApi.js:1421](auth/ClientAPI/AuthApi.js#L1421) |
| `GET` | `/state` | [API_ENDPOINTS.md:124](API_ENDPOINTS.md#L124), [auth/ClientAPI/AuthApi.js:1138](auth/ClientAPI/AuthApi.js#L1138) |
| `POST` | `/state` | [API_ENDPOINTS.md:125](API_ENDPOINTS.md#L125), [auth/ClientAPI/AuthApi.js:1097](auth/ClientAPI/AuthApi.js#L1097), [auth/ClientAPI/AuthApi.js:1101](auth/ClientAPI/AuthApi.js#L1101) |
| `GET` | `/subscription-plans` | [API_ENDPOINTS.md:97](API_ENDPOINTS.md#L97), [auth/ClientAPI/AuthApi.js:1563](auth/ClientAPI/AuthApi.js#L1563) |
| `POST` | `/subscription-plans/purchase` | [API_ENDPOINTS.md:220](API_ENDPOINTS.md#L220), [auth/ClientAPI/AuthApi.js:1696](auth/ClientAPI/AuthApi.js#L1696) |
| `POST` | `/subscriptions/payment/failed` | [API_ENDPOINTS.md:222](API_ENDPOINTS.md#L222), [auth/ClientAPI/AuthApi.js:1768](auth/ClientAPI/AuthApi.js#L1768) |
| `POST` | `/subscriptions/payment/verify` | [API_ENDPOINTS.md:221](API_ENDPOINTS.md#L221), [auth/ClientAPI/AuthApi.js:1744](auth/ClientAPI/AuthApi.js#L1744) |
| `GET` | `/user/{userId}/followers` | [auth/ClientAPI/AuthApi.js:467](auth/ClientAPI/AuthApi.js#L467) |
| `GET` | `/user/{userId}/following` | [auth/ClientAPI/AuthApi.js:467](auth/ClientAPI/AuthApi.js#L467) |
| `GET` | `/users/{userId}/followers` | [auth/ClientAPI/AuthApi.js:467](auth/ClientAPI/AuthApi.js#L467) |
| `GET` | `/users/{userId}/following` | [auth/ClientAPI/AuthApi.js:467](auth/ClientAPI/AuthApi.js#L467) |
| `POST` | `/users/{userId}/report` | [API_ENDPOINTS.md:165](API_ENDPOINTS.md#L165) |
| `POST` | `/users/block` | [API_ENDPOINTS.md:161](API_ENDPOINTS.md#L161), [auth/ClientAPI/AuthApi.js:4507](auth/ClientAPI/AuthApi.js#L4507) |
| `GET` | `/users/blocked` | [API_ENDPOINTS.md:163](API_ENDPOINTS.md#L163), [auth/ClientAPI/AuthApi.js:4581](auth/ClientAPI/AuthApi.js#L4581) |
| `POST` | `/users/follow` | [API_ENDPOINTS.md:157](API_ENDPOINTS.md#L157), [auth/ClientAPI/AuthApi.js:4455](auth/ClientAPI/AuthApi.js#L4455) |
| `GET` | `/users/followers` | [API_ENDPOINTS.md:159](API_ENDPOINTS.md#L159), [auth/ClientAPI/AuthApi.js:467](auth/ClientAPI/AuthApi.js#L467) |
| `GET` | `/users/following` | [API_ENDPOINTS.md:160](API_ENDPOINTS.md#L160), [auth/ClientAPI/AuthApi.js:467](auth/ClientAPI/AuthApi.js#L467) |
| `POST` | `/users/unblock` | [API_ENDPOINTS.md:162](API_ENDPOINTS.md#L162), [auth/ClientAPI/AuthApi.js:4522](auth/ClientAPI/AuthApi.js#L4522) |
| `POST` | `/users/unfollow` | [API_ENDPOINTS.md:158](API_ENDPOINTS.md#L158), [auth/ClientAPI/AuthApi.js:4484](auth/ClientAPI/AuthApi.js#L4484) |
| `GET` | `/wallet` | [API_ENDPOINTS.md:239](API_ENDPOINTS.md#L239), [auth/ClientAPI/AuthApi.js:4597](auth/ClientAPI/AuthApi.js#L4597) |
| `GET` | `/wallet/commissions` | [API_ENDPOINTS.md:240](API_ENDPOINTS.md#L240), [auth/ClientAPI/AuthApi.js:4616](auth/ClientAPI/AuthApi.js#L4616) |
| `GET` | `/wallet/transactions` | [API_ENDPOINTS.md:241](API_ENDPOINTS.md#L241), [auth/ClientAPI/AuthApi.js:4634](auth/ClientAPI/AuthApi.js#L4634) |
| `GET` | `/wallet/withdrawals` | [API_ENDPOINTS.md:242](API_ENDPOINTS.md#L242), [auth/ClientAPI/AuthApi.js:4648](auth/ClientAPI/AuthApi.js#L4648) |
| `POST` | `/wallet/withdrawals` | [API_ENDPOINTS.md:243](API_ENDPOINTS.md#L243), [auth/ClientAPI/AuthApi.js:4662](auth/ClientAPI/AuthApi.js#L4662) |
| `PATCH` | `/wallet/withdrawals/{id}/cancel` | [API_ENDPOINTS.md:244](API_ENDPOINTS.md#L244), [auth/ClientAPI/AuthApi.js:4681](auth/ClientAPI/AuthApi.js#L4681) |
| `GET` | `/youtube/auth` | [API_ENDPOINTS.md:283](API_ENDPOINTS.md#L283), [auth/ClientAPI/AuthApi.js:4321](auth/ClientAPI/AuthApi.js#L4321) |
| `GET` | `/youtube/connection-status` | [auth/ClientAPI/AuthApi.js:4338](auth/ClientAPI/AuthApi.js#L4338) |
| `POST` | `/youtube/live/create` | [API_ENDPOINTS.md:285](API_ENDPOINTS.md#L285), [auth/ClientAPI/AuthApi.js:4376](auth/ClientAPI/AuthApi.js#L4376) |
| `POST` | `/youtube/live/end` | [API_ENDPOINTS.md:287](API_ENDPOINTS.md#L287), [auth/ClientAPI/AuthApi.js:4430](auth/ClientAPI/AuthApi.js#L4430) |
| `GET` | `/youtube/live/list` | [API_ENDPOINTS.md:284](API_ENDPOINTS.md#L284), [auth/ClientAPI/AuthApi.js:4348](auth/ClientAPI/AuthApi.js#L4348) |
| `POST` | `/youtube/live/start` | [API_ENDPOINTS.md:286](API_ENDPOINTS.md#L286), [auth/ClientAPI/AuthApi.js:4400](auth/ClientAPI/AuthApi.js#L4400) |

## App routes

| Screen | Path | Source |
|---|---|---|
| Home | `/` | [navigation/linkingConfig.js:24](navigation/linkingConfig.js#L24) |
| About | `/about` | [navigation/linkingConfig.js:25](navigation/linkingConfig.js#L25) |
| AdLeadResponse | `/ad-lead-response/:submissionId?` | [navigation/linkingConfig.js:143](navigation/linkingConfig.js#L143) |
| AdPlans | `/ad-plans` | [navigation/linkingConfig.js:125](navigation/linkingConfig.js#L125) |
| Add News | `/add-news` | [navigation/linkingConfig.js:63](navigation/linkingConfig.js#L63) |
| Advertise | `/advertise` | [navigation/linkingConfig.js:118](navigation/linkingConfig.js#L118) |
| BlockedUsersScreen | `/blocked-users` | [navigation/linkingConfig.js:73](navigation/linkingConfig.js#L73) |
| PurchaseBlueTick | `/blue-tick` | [navigation/linkingConfig.js:120](navigation/linkingConfig.js#L120) |
| CertificatePreview | `/certificate/preview` | [navigation/linkingConfig.js:109](navigation/linkingConfig.js#L109) |
| Certification | `/certification` | [navigation/linkingConfig.js:67](navigation/linkingConfig.js#L67) |
| ChangeLocation | `/change-location` | [navigation/linkingConfig.js:117](navigation/linkingConfig.js#L117) |
| ChatConversation | `/chat/:chatId?` | [navigation/linkingConfig.js:157](navigation/linkingConfig.js#L157) |
| ChatList | `/chats` | [navigation/linkingConfig.js:156](navigation/linkingConfig.js#L156) |
| ChoosePlan | `/choose-plan` | [navigation/linkingConfig.js:119](navigation/linkingConfig.js#L119) |
| CommerceAdsCenter | `/commerce-ads` | [navigation/linkingConfig.js:121](navigation/linkingConfig.js#L121) |
| Contact | `/contact` | [navigation/linkingConfig.js:26](navigation/linkingConfig.js#L26) |
| EcomSubscription | `/ecom-subscription` | [navigation/linkingConfig.js:135](navigation/linkingConfig.js#L135) |
| EditMember | `/edit-member` | [navigation/linkingConfig.js:83](navigation/linkingConfig.js#L83) |
| e-Paper | `/epaper` | [navigation/linkingConfig.js:64](navigation/linkingConfig.js#L64) |
| FarmingBuy | `/farming` | [navigation/linkingConfig.js:124](navigation/linkingConfig.js#L124) |
| ForgotPassword | `/forgot-password` | [navigation/linkingConfig.js:47](navigation/linkingConfig.js#L47) |
| GroupInfo | `/group-info` | [navigation/linkingConfig.js:163](navigation/linkingConfig.js#L163) |
| IdCardVerify | `/id-card/verify/:token?` | [navigation/linkingConfig.js:149](navigation/linkingConfig.js#L149) |
| ImportantLaws | `/important-laws` | [navigation/linkingConfig.js:28](navigation/linkingConfig.js#L28) |
| InfoPage | `/info/:pageKey?` | [navigation/linkingConfig.js:137](navigation/linkingConfig.js#L137) |
| LegalPolicy | `/legal-policy` | [navigation/linkingConfig.js:136](navigation/linkingConfig.js#L136) |
| Live Streaming | `/live-streaming` | [navigation/linkingConfig.js:65](navigation/linkingConfig.js#L65) |
| Login | `/login` | [navigation/linkingConfig.js:41](navigation/linkingConfig.js#L41) |
| ViewMember | `/member/:id?` | [navigation/linkingConfig.js:77](navigation/linkingConfig.js#L77) |
| QuickMenu | `/menu/:screen?` | [navigation/linkingConfig.js:110](navigation/linkingConfig.js#L110) |
| MyAds | `/my-ads` | [navigation/linkingConfig.js:126](navigation/linkingConfig.js#L126) |
| My Ads Subscription | `/my-ads-subscription` | [navigation/linkingConfig.js:74](navigation/linkingConfig.js#L74) |
| MyAttempts | `/my-attempts` | [navigation/linkingConfig.js:68](navigation/linkingConfig.js#L68) |
| My Ecom Subscription | `/my-ecom-subscription` | [navigation/linkingConfig.js:75](navigation/linkingConfig.js#L75) |
| MyEnquiries | `/my-enquiries` | [navigation/linkingConfig.js:128](navigation/linkingConfig.js#L128) |
| MyListings | `/my-listings` | [navigation/linkingConfig.js:129](navigation/linkingConfig.js#L129) |
| My Network | `/my-network` | [navigation/linkingConfig.js:51](navigation/linkingConfig.js#L51) |
| My News | `/my-news` | [navigation/linkingConfig.js:61](navigation/linkingConfig.js#L61) |
| My Quiz Subscription | `/my-quiz-subscription` | [navigation/linkingConfig.js:76](navigation/linkingConfig.js#L76) |
| My Subscriptions | `/my-subscriptions` | [navigation/linkingConfig.js:69](navigation/linkingConfig.js#L69) |
| News Feed | `/news-feed` | [navigation/linkingConfig.js:62](navigation/linkingConfig.js#L62) |
| NewsDetails | `/news/:id` | [navigation/linkingConfig.js:29](navigation/linkingConfig.js#L29) |
| NewspaperPage | `/newspaper` | [navigation/linkingConfig.js:131](navigation/linkingConfig.js#L131) |
| NewspaperList | `/newspapers` | [navigation/linkingConfig.js:132](navigation/linkingConfig.js#L132) |
| Notifications | `/notifications` | [navigation/linkingConfig.js:70](navigation/linkingConfig.js#L70) |
| Otp | `/otp` | [navigation/linkingConfig.js:49](navigation/linkingConfig.js#L49) |
| Payment | `/payment` | [navigation/linkingConfig.js:106](navigation/linkingConfig.js#L106) |
| PaymentHistory | `/payment-history` | [navigation/linkingConfig.js:72](navigation/linkingConfig.js#L72) |
| Preview | `/preview` | [navigation/linkingConfig.js:133](navigation/linkingConfig.js#L133) |
| Profile | `/profile` | [navigation/linkingConfig.js:50](navigation/linkingConfig.js#L50) |
| QrScanner | `/qr-scanner` | [navigation/linkingConfig.js:155](navigation/linkingConfig.js#L155) |
| QuizSubscription | `/quiz-subscription` | [navigation/linkingConfig.js:134](navigation/linkingConfig.js#L134) |
| AttemptQuiz | `/quiz/attempt` | [navigation/linkingConfig.js:107](navigation/linkingConfig.js#L107) |
| QuizResult | `/quiz/result` | [navigation/linkingConfig.js:108](navigation/linkingConfig.js#L108) |
| Feed | `/reel/:id?` | [navigation/linkingConfig.js:35](navigation/linkingConfig.js#L35) |
| Refer | `/refer` | [navigation/linkingConfig.js:116](navigation/linkingConfig.js#L116) |
| Register | `/register` | [navigation/linkingConfig.js:42](navigation/linkingConfig.js#L42) |
| DistrictSelect | `/register/district` | [navigation/linkingConfig.js:44](navigation/linkingConfig.js#L44) |
| StateSelect | `/register/state` | [navigation/linkingConfig.js:43](navigation/linkingConfig.js#L43) |
| TalukaSelect | `/register/taluka` | [navigation/linkingConfig.js:45](navigation/linkingConfig.js#L45) |
| VillageSelect | `/register/village` | [navigation/linkingConfig.js:46](navigation/linkingConfig.js#L46) |
| ResetPassword | `/reset-password` | [navigation/linkingConfig.js:48](navigation/linkingConfig.js#L48) |
| Sell | `/sell` | [navigation/linkingConfig.js:123](navigation/linkingConfig.js#L123) |
| SellerEnquiryDashboard | `/seller/enquiries` | [navigation/linkingConfig.js:127](navigation/linkingConfig.js#L127) |
| SellerReports | `/seller/reports` | [navigation/linkingConfig.js:130](navigation/linkingConfig.js#L130) |
| Settings | `/settings` | [navigation/linkingConfig.js:71](navigation/linkingConfig.js#L71) |
| Ecome | `/shop` | [navigation/linkingConfig.js:122](navigation/linkingConfig.js#L122) |
| Start Live | `/start-live` | [navigation/linkingConfig.js:66](navigation/linkingConfig.js#L66) |
| Subscription Plans | `/subscription-plans` | [navigation/linkingConfig.js:54](navigation/linkingConfig.js#L54) |
| SubscriptionPlanDetails | `/subscription-plans/:planId?` | [navigation/linkingConfig.js:55](navigation/linkingConfig.js#L55) |
| UserProfile | `/u/:userId` | [navigation/linkingConfig.js:84](navigation/linkingConfig.js#L84) |
| UserPublicProfile | `/user/:userId?` | [navigation/linkingConfig.js:90](navigation/linkingConfig.js#L90) |
| VerifyMember | `/verify` | [navigation/linkingConfig.js:105](navigation/linkingConfig.js#L105) |
| Wallet | `/wallet` | [navigation/linkingConfig.js:52](navigation/linkingConfig.js#L52) |
| WhatIsRTI | `/what-is-rti` | [navigation/linkingConfig.js:27](navigation/linkingConfig.js#L27) |
| Withdraw | `/withdraw` | [navigation/linkingConfig.js:53](navigation/linkingConfig.js#L53) |

### Route aliases

| Incoming path | App route | Source |
|---|---|---|
| `/dashboard` | `/menu` | [navigation/linkingConfig.js:298](navigation/linkingConfig.js#L298) |
| `/menu/settings, /menu/settings/` | `/settings` | [navigation/linkingConfig.js:299](navigation/linkingConfig.js#L299) |
| `/about-us` | `/about` | [navigation/linkingConfig.js:300](navigation/linkingConfig.js#L300) |
| `/contact-us` | `/contact` | [navigation/linkingConfig.js:301](navigation/linkingConfig.js#L301) |
| `/feed, /feeds, /reels` | `/reel` | [navigation/linkingConfig.js:302](navigation/linkingConfig.js#L302) |
| `/feed/:value` | `/reel/:value` | [navigation/linkingConfig.js:303](navigation/linkingConfig.js#L303) |
| `/news-details/:value` | `/news/:value` | [navigation/linkingConfig.js:304](navigation/linkingConfig.js#L304) |
| `/UserPublicProfile` | `/user` | [navigation/linkingConfig.js:305](navigation/linkingConfig.js#L305) |
| `/privacy, /privacy-policy` | `/info/privacy` | [navigation/linkingConfig.js:306](navigation/linkingConfig.js#L306) |
| `/terms, /terms-and-conditions` | `/info/terms` | [navigation/linkingConfig.js:307](navigation/linkingConfig.js#L307) |
| `/e-paper` | `/epaper` | [navigation/linkingConfig.js:308](navigation/linkingConfig.js#L308) |
| `/ecommerce, /store, /ecome` | `/shop` | [navigation/linkingConfig.js:309](navigation/linkingConfig.js#L309) |
| `/post-news` | `/add-news` | [navigation/linkingConfig.js:310](navigation/linkingConfig.js#L310) |
| `/network` | `/my-network` | [navigation/linkingConfig.js:311](navigation/linkingConfig.js#L311) |
| `/plans` | `/subscription-plans` | [navigation/linkingConfig.js:312](navigation/linkingConfig.js#L312) |
| `/my-subscription` | `/my-subscriptions` | [navigation/linkingConfig.js:313](navigation/linkingConfig.js#L313) |
| `/live` | `/live-streaming` | [navigation/linkingConfig.js:314](navigation/linkingConfig.js#L314) |
| `/broadcast` | `/start-live` | [navigation/linkingConfig.js:315](navigation/linkingConfig.js#L315) |
| `/certificate` | `/certification` | [navigation/linkingConfig.js:316](navigation/linkingConfig.js#L316) |
| `/alerts` | `/notifications` | [navigation/linkingConfig.js:317](navigation/linkingConfig.js#L317) |
| `/ecom-enquiries, /enquiries` | `/my-enquiries` | [navigation/linkingConfig.js:318](navigation/linkingConfig.js#L318) |
| `/listings` | `/my-listings` | [navigation/linkingConfig.js:319](navigation/linkingConfig.js#L319) |
| `/seller-enquiries` | `/seller/enquiries` | [navigation/linkingConfig.js:320](navigation/linkingConfig.js#L320) |
| `/seller-reports` | `/seller/reports` | [navigation/linkingConfig.js:321](navigation/linkingConfig.js#L321) |
| `/purchase-blue-tick` | `/blue-tick` | [navigation/linkingConfig.js:322](navigation/linkingConfig.js#L322) |
| `/farming-buy` | `/farming` | [navigation/linkingConfig.js:323](navigation/linkingConfig.js#L323) |
| `/quiz, /attempt-quiz` | `/quiz/attempt` | [navigation/linkingConfig.js:324](navigation/linkingConfig.js#L324) |
| `/certificate-preview` | `/certificate/preview` | [navigation/linkingConfig.js:325](navigation/linkingConfig.js#L325) |
| `/id-card-verify/:value` | `/id-card/verify/:value` | [navigation/linkingConfig.js:326](navigation/linkingConfig.js#L326) |

## Absolute URL references

Includes hosts, media, documentation, development URLs and examples from tracked files. Query values are represented by placeholders. The scan skips environment files, dependency lockfiles and Firebase configuration. Each row shows up to four source references.

| URL | Source |
|---|---|
| `http://189.72.144.238` | [utils/videoWithMusic.js:34](utils/videoWithMusic.js#L34) |
| `http://localhost` | [screens/FeedScreen.js:94](screens/FeedScreen.js#L94), [screens/NewsDetailsScreen.js:110](screens/NewsDetailsScreen.js#L110), [utils/storyHelpers.js:26](utils/storyHelpers.js#L26) |
| `http://localhost:${PORT` | [proxy.js:27](proxy.js#L27) |
| `http://localhost:19006` | [navigation/linkingConfig.js:12](navigation/linkingConfig.js#L12) |
| `http://localhost:3000` | [navigation/linkingConfig.js:13](navigation/linkingConfig.js#L13) |
| `http://localhost:8082` | [navigation/linkingConfig.js:11](navigation/linkingConfig.js#L11) |
| `http://www.w3.org/2000/svg` | [store/UserStore.js:2440](store/UserStore.js#L2440), [utils/documentGenerator.js:213](utils/documentGenerator.js#L213), [utils/documentGenerator.js:244](utils/documentGenerator.js#L244), [utils/documentGenerator.js:252](utils/documentGenerator.js#L252) |
| `https://189.72.144.238` | [components/ProfileAvatar.js:6](components/ProfileAvatar.js#L6), [constants/idCardVerifyConfig.js:5](constants/idCardVerifyConfig.js#L5), [constants/idCardVerifyConfig.js:13](constants/idCardVerifyConfig.js#L13), [metro.config.js:31](metro.config.js#L31) |
| `https://189.72.144.238/` | [components/LiveStreamPlayer.js:42](components/LiveStreamPlayer.js#L42), [deploy.md:157](deploy.md#L157), [news-share.php:72](news-share.php#L72) |
| `https://189.72.144.238/api/api` | [API_ENDPOINTS.md:11](API_ENDPOINTS.md#L11), [API_ENDPOINTS.md:13](API_ENDPOINTS.md#L13), [auth/ClientAPI/AuthApi.js:4](auth/ClientAPI/AuthApi.js#L4), [auth/ClientAPI/AuthApi.js:6](auth/ClientAPI/AuthApi.js#L6) |
| `https://189.72.144.238/api/api/:path*` | [vercel.json:6](vercel.json#L6) |
| `https://189.72.144.238/api/api/*` | [api-proxy.php:4](api-proxy.php#L4), [scripts/prepare-plesk-build.js:184](scripts/prepare-plesk-build.js#L184) |
| `https://189.72.144.238/api/api/id-cards/verify/` | [public/verify.html:279](public/verify.html#L279) |
| `https://189.72.144.238/api/api/profile/` | [public/verify.html:131](public/verify.html#L131) |
| `https://189.72.144.238/api/api/profile/{user_id` | [utils/idCardService.js:8](utils/idCardService.js#L8) |
| `https://189.72.144.238/storage` | [scripts/prepare-plesk-build.js:388](scripts/prepare-plesk-build.js#L388) |
| `https://189.72.144.238/storage/` | [news-share.php:74](news-share.php#L74) |
| `https://189.72.144.238/storage/:path*` | [vercel.json:7](vercel.json#L7) |
| `https://api.whatsapp.com/send?text={value}` | [components/SocialShareModal.js:140](components/SocialShareModal.js#L140), [screens/FeedScreen.js:622](screens/FeedScreen.js#L622), [screens/FeedScreen.js:629](screens/FeedScreen.js#L629) |
| `https://chat.expo.dev):` | [README.md:61](README.md#L61) |
| `https://checkout.razorpay.com/v1/checkout.js` | [utils/razorpayCheckout.js:20](utils/razorpayCheckout.js#L20), [utils/razorpayCheckout.js:27](utils/razorpayCheckout.js#L27) |
| `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4` | [screens/FeedScreen.js:86](screens/FeedScreen.js#L86) |
| `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4` | [screens/FeedScreen.js:87](screens/FeedScreen.js#L87) |
| `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4` | [screens/FeedScreen.js:88](screens/FeedScreen.js#L88) |
| `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4` | [screens/FeedScreen.js:956](screens/FeedScreen.js#L956) |
| `https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutbackOnStreetAndDirt.mp4` | [screens/FeedScreen.js:968](screens/FeedScreen.js#L968) |
| `https://demo.bhartiyamahitiadhikar.com` | [scripts/fix-web-base-path.js:49](scripts/fix-web-base-path.js#L49) |
| `https://demo.bhartiyamahitiadhikar.com/` | [navigation/linkingConfig.js:10](navigation/linkingConfig.js#L10) |
| `https://demo.bhartiyamahitiadhikar.com/api/api` | [api-proxy.php:15](api-proxy.php#L15) |
| `https://developer.apple.com/sf-symbols/` | [components/ui/icon-symbol.tsx:14](components/ui/icon-symbol.tsx#L14) |
| `https://docs.expo.dev/):` | [README.md:53](README.md#L53) |
| `https://docs.expo.dev/develop/development-builds/introduction/` | [README.md:32](README.md#L32) |
| `https://docs.expo.dev/guides` | [README.md:53](README.md#L53) |
| `https://docs.expo.dev/guides/color-schemes/` | [hooks/use-theme-color.ts:3](hooks/use-theme-color.ts#L3) |
| `https://docs.expo.dev/guides/using-eslint/` | [eslint.config.js:1](eslint.config.js#L1) |
| `https://docs.expo.dev/router/introduction` | [README.md:37](README.md#L37) |
| `https://docs.expo.dev/tutorial/introduction/):` | [README.md:54](README.md#L54) |
| `https://docs.expo.dev/workflow/android-studio-emulator/` | [README.md:33](README.md#L33) |
| `https://docs.expo.dev/workflow/ios-simulator/` | [README.md:34](README.md#L34) |
| `https://expo.dev` | [README.md:14](README.md#L14) |
| `https://expo.dev/go` | [README.md:35](README.md#L35) |
| `https://fonts.googleapis.com` | [public/verify.html:8](public/verify.html#L8) |
| `https://fonts.googleapis.com/css2?family={value}` | [App.js:40](App.js#L40), [components/newspaper/PDFExporter.js:193](components/newspaper/PDFExporter.js#L193), [public/verify.html:10](public/verify.html#L10), [screens/EcomeScreen.js:107](screens/EcomeScreen.js#L107) |
| `https://fonts.gstatic.com` | [public/verify.html:9](public/verify.html#L9) |
| `https://github.com/expo/expo):` | [README.md:60](README.md#L60) |
| `https://i.pravatar.cc/100?img={value}` | [screens/FeedScreen.js:918](screens/FeedScreen.js#L918), [screens/FeedScreen.js:930](screens/FeedScreen.js#L930), [screens/FeedScreen.js:942](screens/FeedScreen.js#L942), [screens/FeedScreen.js:954](screens/FeedScreen.js#L954) |
| `https://i.pravatar.cc/120?u={value}` | [screens/AboutScreen.js:19](screens/AboutScreen.js#L19), [screens/AboutScreen.js:20](screens/AboutScreen.js#L20), [screens/AboutScreen.js:21](screens/AboutScreen.js#L21), [screens/AboutScreen.js:22](screens/AboutScreen.js#L22) |
| `https://i.pravatar.cc/96?u={value}` | [constants/homeData.js:71](constants/homeData.js#L71), [constants/homeData.js:83](constants/homeData.js#L83), [constants/homeData.js:95](constants/homeData.js#L95), [constants/homeData.js:107](constants/homeData.js#L107) |
| `https://icons.expo.fyi` | [components/ui/icon-symbol.tsx:13](components/ui/icon-symbol.tsx#L13) |
| `https://mail.google.com/mail/?view={value}&fs={value}&su={value}` | [screens/ReferScreen.js:28](screens/ReferScreen.js#L28) |
| `https://mail.google.com/mail/?view={value}&fs={value}&to={value}&su={value}` | [pages/SettingsScreen.js:309](pages/SettingsScreen.js#L309) |
| `https://maps.google.com/?q={value}` | [screens/ContactScreen.js:201](screens/ContactScreen.js#L201) |
| `https://picsum.photos/1200/200?random={value}` | [screens/AboutScreen.js:300](screens/AboutScreen.js#L300) |
| `https://picsum.photos/1200/600?random={value}` | [data/newsData.js:9](data/newsData.js#L9) |
| `https://picsum.photos/300/200?random={value}` | [data/newsData.js:117](data/newsData.js#L117), [data/newsData.js:124](data/newsData.js#L124), [data/newsData.js:131](data/newsData.js#L131), [data/newsData.js:138](data/newsData.js#L138) |
| `https://picsum.photos/400/300?random={value}` | [data/newsData.js:55](data/newsData.js#L55), [data/newsData.js:65](data/newsData.js#L65), [data/newsData.js:75](data/newsData.js#L75), [data/newsData.js:85](data/newsData.js#L85) |
| `https://picsum.photos/600/400?random={value}` | [data/newsData.js:22](data/newsData.js#L22), [data/newsData.js:32](data/newsData.js#L32), [data/newsData.js:42](data/newsData.js#L42) |
| `https://picsum.photos/700/450?random={value}` | [screens/AboutScreen.js:147](screens/AboutScreen.js#L147) |
| `https://picsum.photos/seed/rti-astrology-1/900/640` | [constants/homeData.js:121](constants/homeData.js#L121) |
| `https://picsum.photos/seed/rti-election-1/900/640` | [constants/homeData.js:97](constants/homeData.js#L97) |
| `https://picsum.photos/seed/rti-election-2/900/640` | [constants/homeData.js:169](constants/homeData.js#L169) |
| `https://picsum.photos/seed/rti-english-horoscope-1/900/640` | [constants/homeData.js:145](constants/homeData.js#L145) |
| `https://picsum.photos/seed/rti-hindi-horoscope-1/900/640` | [constants/homeData.js:133](constants/homeData.js#L133) |
| `https://picsum.photos/seed/rti-latest-1/900/640` | [constants/homeData.js:73](constants/homeData.js#L73) |
| `https://picsum.photos/seed/rti-latest-2/900/640` | [constants/homeData.js:85](constants/homeData.js#L85) |
| `https://picsum.photos/seed/rti-latest-3/900/640` | [constants/homeData.js:205](constants/homeData.js#L205) |
| `https://picsum.photos/seed/rti-politics-1/900/640` | [constants/homeData.js:157](constants/homeData.js#L157) |
| `https://picsum.photos/seed/rti-politics-2/900/640` | [constants/homeData.js:193](constants/homeData.js#L193) |
| `https://picsum.photos/seed/rti-politics-3/900/640` | [constants/homeData.js:217](constants/homeData.js#L217) |
| `https://picsum.photos/seed/rti-viral-1/900/640` | [constants/homeData.js:109](constants/homeData.js#L109) |
| `https://picsum.photos/seed/rti-viral-2/900/640` | [constants/homeData.js:181](constants/homeData.js#L181) |
| `https://picsum.photos/seed/rti1/600/900` | [screens/FeedScreen.js:921](screens/FeedScreen.js#L921) |
| `https://picsum.photos/seed/rti2/600/900` | [screens/FeedScreen.js:933](screens/FeedScreen.js#L933) |
| `https://picsum.photos/seed/rti3/600/900` | [screens/FeedScreen.js:945](screens/FeedScreen.js#L945) |
| `https://picsum.photos/seed/rti4/600/900` | [screens/FeedScreen.js:957](screens/FeedScreen.js#L957) |
| `https://picsum.photos/seed/rti5/600/900` | [screens/FeedScreen.js:969](screens/FeedScreen.js#L969) |
| `https://play.google.com/store/apps/details?id={value}` | [pages/SettingsScreen.js:317](pages/SettingsScreen.js#L317) |
| `https://reactnativeunistyles.vercel.app` | [constants/theme.ts:3](constants/theme.ts#L3) |
| `https://rti-news.local/papers/rti-news-2026-03-22.pdf` | [store/UserStore.js:1040](store/UserStore.js#L1040) |
| `https://rti-news.local/papers/rti-news-2026-03-23.pdf` | [store/UserStore.js:1039](store/UserStore.js#L1039) |
| `https://rti-news.local/papers/rti-news-2026-03-24.pdf` | [store/UserStore.js:1038](store/UserStore.js#L1038) |
| `https://rtinews.in` | [components/SocialShareModal.js:28](components/SocialShareModal.js#L28), [constants/idCardVerifyConfig.js:16](constants/idCardVerifyConfig.js#L16), [navigation/linkingConfig.js:8](navigation/linkingConfig.js#L8), [news-share.php:15](news-share.php#L15) |
| `https://rtinews.in/app` | [utils/shareNews.js:15](utils/shareNews.js#L15) |
| `https://rtinews.in/news/` | [news-share.php:3](news-share.php#L3), [utils/shareNews.js:133](utils/shareNews.js#L133) |
| `https://rtinews.in/news/${encodeURIComponent(article.id` | [screens/NewsDetailsScreen.js:1100](screens/NewsDetailsScreen.js#L1100), [screens/NewsDetailsScreen.js:1267](screens/NewsDetailsScreen.js#L1267) |
| `https://rtinews.in/news/${encodeURIComponent(item.id` | [pages/NewsFeedScreen.js:874](pages/NewsFeedScreen.js#L874) |
| `https://rtinews.in/news/${encodeURIComponent(m[1` | [components/SocialShareModal.js:32](components/SocialShareModal.js#L32) |
| `https://rtinews.in/news/${encodeURIComponent(selectedShareItem.id` | [pages/NewsFeedScreen.js:1924](pages/NewsFeedScreen.js#L1924) |
| `https://rtinews.in/news/${encodeURIComponent(story.id` | [components/NewsFeedCard.js:1097](components/NewsFeedCard.js#L1097) |
| `https://rtinews.in/news/${post.id` | [screens/FeedScreen.js:123](screens/FeedScreen.js#L123), [screens/FeedScreen.js:607](screens/FeedScreen.js#L607), [screens/FeedScreen.js:683](screens/FeedScreen.js#L683) |
| `https://rtinews.in/rti-news` | [utils/idCardService.js:28](utils/idCardService.js#L28) |
| `https://rtinews.in/verify?d={value}` | [pages/VerifyMemberScreen.js:62](pages/VerifyMemberScreen.js#L62), [pages/ViewMemberScreen.js:62](pages/ViewMemberScreen.js#L62), [utils/verificationHelpers.js:5](utils/verificationHelpers.js#L5) |
| `https://t.me/` | [components/LeftEcomSidebar.js:12](components/LeftEcomSidebar.js#L12) |
| `https://t.me/share/url?url={value}&text={value}` | [components/SocialShareModal.js:179](components/SocialShareModal.js#L179), [pages/UserPublicProfileScreen.js:201](pages/UserPublicProfileScreen.js#L201), [screens/FeedScreen.js:645](screens/FeedScreen.js#L645), [screens/FeedScreen.js:649](screens/FeedScreen.js#L649) |
| `https://tamagui.dev/` | [constants/theme.ts:3](constants/theme.ts#L3) |
| `https://telegram.org/` | [components/AppFooter.js:59](components/AppFooter.js#L59) |
| `https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8` | [LIVE_STREAMING_SETUP.md:23](LIVE_STREAMING_SETUP.md#L23), [constants/liveStreamingConfig.js:3](constants/liveStreamingConfig.js#L3) |
| `https://translation.googleapis.com/language/translate/v2` | [contexts/LanguageContext.js:573](contexts/LanguageContext.js#L573) |
| `https://translation.googleapis.com/language/translate/v2?key={value}` | [API_ENDPOINTS.md:295](API_ENDPOINTS.md#L295) |
| `https://twitter.com/intent/tweet?text={value}` | [pages/UserPublicProfileScreen.js:202](pages/UserPublicProfileScreen.js#L202) |
| `https://twitter.com/intent/tweet?text={value}&url={value}` | [components/SocialShareModal.js:215](components/SocialShareModal.js#L215), [screens/FeedScreen.js:661](screens/FeedScreen.js#L661) |
| `https://u.expo.dev/0c7d31bb-fb96-4cd6-8848-ba39460ed50b` | [app.json:126](app.json#L126) |
| `https://u.expo.dev/1dedb0f7-9dc5-47e3-9679-427549c6138a` | [app.json:132](app.json#L132) |
| `https://wa.me/?text={value}` | [pages/UserPublicProfileScreen.js:199](pages/UserPublicProfileScreen.js#L199), [screens/ReferScreen.js:26](screens/ReferScreen.js#L26), [screens/ReferScreen.js:27](screens/ReferScreen.js#L27) |
| `https://wa.me/${fullPhone}?text={value}` | [utils/adRedirect.js:132](utils/adRedirect.js#L132) |
| `https://wa.me/${ORG_INFO.whatsapp.replace(/[^0-9]/g` | [pages/VerifyMemberScreen.js:187](pages/VerifyMemberScreen.js#L187), [pages/ViewMemberScreen.js:187](pages/ViewMemberScreen.js#L187) |
| `https://wa.me/${phone}?text={value}` | [pages/MyEnquiriesScreen.js:665](pages/MyEnquiriesScreen.js#L665) |
| `https://wa.me/${WHATSAPP_NUMBER` | [pages/SettingsScreen.js:302](pages/SettingsScreen.js#L302) |
| `https://wa.me/91${phone}?text={value}` | [pages/SellerEnquiryDashboardScreen.js:156](pages/SellerEnquiryDashboardScreen.js#L156), [screens/FarmingBuyScreen.js:599](screens/FarmingBuyScreen.js#L599) |
| `https://wa.me/91${String(adData.extraValues?.whatsapp_number={value}` | [store/UserStore.js:7987](store/UserStore.js#L7987) |
| `https://wa.me/91${String(result.whatsappNumber).replace(/` | [components/AdLeadFormModal.js:62](components/AdLeadFormModal.js#L62) |
| `https://web.whatsapp.com/send?text={value}` | [components/SocialShareModal.js:150](components/SocialShareModal.js#L150), [screens/FeedScreen.js:625](screens/FeedScreen.js#L625) |
| `https://www.bhartiyamahitiadhikar.com/whats-rti.aspx` | [utils/verificationHelpers.js:13](utils/verificationHelpers.js#L13) |
| `https://www.facebook.com/search/pages?q={value}` | [constants/socialLinks.js:6](constants/socialLinks.js#L6) |
| `https://www.facebook.com/sharer/sharer.php?u={value}` | [components/SocialShareModal.js:230](components/SocialShareModal.js#L230), [pages/UserPublicProfileScreen.js:200](pages/UserPublicProfileScreen.js#L200), [screens/FeedScreen.js:672](screens/FeedScreen.js#L672) |
| `https://www.google.com/maps?q={value}&z={value}&output={value}` | [screens/ContactScreen.js:79](screens/ContactScreen.js#L79) |
| `https://www.google.com/maps/embed?pb={value}` | [screens/ContactScreen.js:41](screens/ContactScreen.js#L41) |
| `https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js` | [public/firebase-messaging-sw.js:36](public/firebase-messaging-sw.js#L36) |
| `https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js` | [public/firebase-messaging-sw.js:37](public/firebase-messaging-sw.js#L37) |
| `https://www.instagram.com/bhartiya_voice/` | [constants/socialLinks.js:9](constants/socialLinks.js#L9) |
| `https://www.nativewind.dev/` | [constants/theme.ts:3](constants/theme.ts#L3) |
| `https://www.npmjs.com/package/create-expo-app` | [README.md:14](README.md#L14) |
| `https://www.rtinews.in` | [navigation/linkingConfig.js:9](navigation/linkingConfig.js#L9) |
| `https://www.youtube.com/@AllindiaRTiNewsNetwork` | [constants/socialLinks.js:8](constants/socialLinks.js#L8) |
| `https://www.youtube.com/embed/${match[1]}?autoplay={value}&playsinline={value}&controls={value}&fs={value}&rel={value}&origin={value}&widget_referrer={value}` | [components/LiveStreamPlayer.js:15](components/LiveStreamPlayer.js#L15) |
| `https://x.com/rticheck` | [constants/socialLinks.js:7](constants/socialLinks.js#L7) |
| `https://YOUR-SERVER.com/uploads/` | [constants/mediaConfig.js:6](constants/mediaConfig.js#L6) |
| `https://your-server/live/stream.m3u8` | [pages/LiveBroadcastScreen.js:565](pages/LiveBroadcastScreen.js#L565) |
| `rtmp://a.rtmp.youtube.com/live2` | [constants/liveStreamingConfig.js:2](constants/liveStreamingConfig.js#L2) |
| `rtmp://your-server/live` | [pages/LiveBroadcastScreen.js:545](pages/LiveBroadcastScreen.js#L545) |
| `rtmps://a.rtmps.youtube.com/live2` | [LIVE_STREAMING_SETUP.md:22](LIVE_STREAMING_SETUP.md#L22), [constants/liveStreamingConfig.js:1](constants/liveStreamingConfig.js#L1) |
| `ws://advertisement` | [auth/ClientAPI/AuthApi.js:3385](auth/ClientAPI/AuthApi.js#L3385) |
| `ws://lead-form` | [store/UserStore.js:7993](store/UserStore.js#L7993) |
| `ws://profile/${encodeURIComponent(user.email` | [store/UserStore.js:7994](store/UserStore.js#L7994) |
