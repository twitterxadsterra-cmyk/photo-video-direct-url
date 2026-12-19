# Photo & Video to Direct URL — সেটআপ গাইড (বাজেট ০)

ব্যবস্থা: GitHub Pages (সাইট) + Cloudflare Worker (password gate + গোপন চাবি) + Internet Archive (ফাইল জমা, Direct URL)।
Traffic যতই আসুক, bandwidth-এর কোনো বিল/quota শেষ হবে না। ফাইলগুলো public থাকবে।
সীমা: Photo সর্বোচ্চ 10 MB, Video সর্বোচ্চ 64 MB।

## ধাপ ১ — Internet Archive অ্যাকাউন্ট ও চাবি

1. https://archive.org -এ ফ্রি অ্যাকাউন্ট খুলুন (কার্ড লাগবে না), email verify করুন।
2. তারপর এই পেজে যান: https://archive.org/account/s3.php
3. ওখানে দুটো চাবি পাবেন: **Access Key** আর **Secret Key**।
4. ⚠️ এই চাবি কাউকে পাঠাবেন না, চ্যাটেও না। শুধু ধাপ ২-তে Worker-এর secret-এ বসাবেন।

## ধাপ ২ — Cloudflare Worker (ফ্রি, কার্ড লাগবে না)

1. https://dash.cloudflare.com -এ ফ্রি অ্যাকাউন্ট খুলুন।
2. বাম পাশে **Workers & Pages** → **Create** → **Create Worker** → নাম দিন, যেমন:

```
direct-url-upload
```

3. **Deploy** করুন, তারপর **Edit code**-এ গিয়ে পুরনো কোড মুছে `worker.js` ফাইলের পুরো কোড বসিয়ে আবার **Deploy** করুন।
4. Worker-এর **Settings** → **Variables and Secrets** → একে একে তিনটা **Secret** যোগ করুন। নামগুলো হুবহু এভাবে:

```
UPLOAD_PASSWORD
```

এর মান হবে আপনার নিজের বানানো শক্ত password — সাইটে ঢুকতে এটাই লাগবে।

```
IA_ACCESS_KEY
```

এর মান হবে ধাপ ১-এর Access Key।

```
IA_SECRET_KEY
```

এর মান হবে ধাপ ১-এর Secret Key।

5. আবার **Deploy** করুন। Worker-এর ঠিকানাটা কপি করে রাখুন, দেখতে এমন:

```
https://direct-url-upload.আপনারনাম.workers.dev
```

## ধাপ ৩ — GitHub Pages-এ সাইট

1. GitHub-এ নতুন **public** repository বানান, নাম যেমন:

```
photo-video-direct-url
```

2. প্যাকেজের এই ফাইলগুলো repo-তে upload করুন: `index.html`, `sw.js`, `manifest.webmanifest`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`। (`worker.js` আর এই গাইড repo-তে তোলার দরকার নেই।)
3. `index.html`-এর একদম উপরে এই লাইনটা খুঁজুন:

```
const WORKER_URL = "";
```

খালি জায়গায় ধাপ ২-এর Worker ঠিকানা বসান, যেমন:

```
const WORKER_URL = "https://direct-url-upload.আপনারনাম.workers.dev";
```

4. Repo-র **Settings** → **Pages** → Source: **Deploy from a branch** → Branch: **main**, folder: **/ (root)** → **Save**।
5. কিছুক্ষণ পর সাইট Live হবে এই ঠিকানায়:

```
https://আপনার-github-নাম.github.io/photo-video-direct-url/
```

## ধাপ ৪ — টেস্ট

1. সাইট খুলুন → password দিন → Unlock।
2. ছোট একটা ছবি আপলোড করে দেখুন Direct URL আসে কিনা।
3. লিংকটা খুলতে কয়েক মিনিট লাগতে পারে (Internet Archive তৈরি করে নেয়)। তারপর লিংক স্থায়ী।
4. মোবাইলে **Install App** বাটনে চাপ দিলে অ্যাপের মতো বসে যাবে।

## মনে রাখবেন

- সাইট public হলেও আপলোড শুধু password জানা মানুষই করতে পারবে।
- আপলোড করা ফাইল public — লিংক থাকলে যে কেউ দেখতে পারবে, খুঁজেও পাওয়া যেতে পারে।
- নিজের অধিকার নেই এমন ভিডিও/ছবি দিলে Internet Archive সরিয়ে দিতে পারে, তখন লিংক কাজ করবে না।
- Password ভুলে গেলে Cloudflare Worker-এর secret বদলে নতুন password বসালেই হবে।
