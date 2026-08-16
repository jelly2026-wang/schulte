/* 舒尔特方格 · Service Worker
 * 作用：缓存游戏文件，让安装后的 App 可以离线运行。
 * 注意：Service Worker 只在 http/https 访问时生效（file:// 打开会自动跳过）。
 */
var CACHE = 'schulte-v1';

self.addEventListener('install', function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (cache) {
      return cache.addAll([
        './舒尔特方格.html',
        './manifest.webmanifest',
        './icons/icon-192.png',
        './icons/icon-512.png',
        './icons/apple-touch-icon.png'
      ]);
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

function cachePut(request, response) {
  if (response.ok) {
    var copy = response.clone();
    caches.open(CACHE).then(function (cache) { cache.put(request, copy); });
  }
}

self.addEventListener('fetch', function (e) {
  var url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // 只处理本站资源

  // 页面导航：优先网络（保证拿到最新版），离线时回退到缓存的页面
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request).then(function (res) { cachePut(e.request, res); return res; })
        .catch(function () { return caches.match('./舒尔特方格.html'); })
    );
    return;
  }

  if (e.request.method !== 'GET') return;

  // 静态资源：缓存优先，没有则网络获取并存入缓存
  e.respondWith(
    caches.match(e.request).then(function (hit) {
      return hit || fetch(e.request).then(function (res) { cachePut(e.request, res); return res; });
    })
  );
});
