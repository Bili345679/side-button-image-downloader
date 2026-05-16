// ==UserScript==
// @name         图片前进键下载（支持自定义获取规则）
// @namespace    http://tampermonkey.net/
// @version      1.5
// @description  鼠标悬浮图片按前进键下载，可自定义 Referer 和图片地址获取规则
// @match        *://*/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// ==/UserScript==

(function() {
    'use strict';
    // 1.5
    //  下载请求头添加 特殊域名与path特殊处理
    //  拦截前进键
    // 1.4
    //  下载请求头添加 Referer


    const FORWARD_BUTTON = 4;
    let currentHoverImg = null;
    let activeIndicator = null;

    // ================= 自定义规则配置（用户可修改） =================
    // 格式：域名 -> { 路径模式: 处理函数 }
    // 路径模式支持 * 通配符，例如 "/pic*" 匹配所有以 /pic 开头的路径
    const SPECIAL_RULES = {
        // "jandan.net": {
        //     "/pic": function(img, defaultSrc) {
        //         // 示例：如果图片父级 class="img-container"，则取父级下第一个 div 内 a 标签的 href
        //         const parent = img.parentElement;
        //         if (parent && parent.classList.contains('img-container')) {
        //             const firstDiv = parent.querySelector('div');
        //             if (firstDiv) {
        //                 const a = firstDiv.querySelector('a');
        //                 if (a && a.href) {
        //                     return a.href;
        //                 }
        //             }
        //         }
        //         // 否则返回 null，表示使用默认图片地址
        //         return null;
        //     }
        // },
        // 你可以继续添加其它网站规则，例如：
        // "pixiv.net": {
        //     "/artworks/*": function(img, defaultSrc) {
        //         // 自定义逻辑...
        //         return img.dataset.fullUrl || defaultSrc;
        //     }
        // }
    };

    // 辅助函数：匹配当前 URL 是否命中某条规则，并返回对应的处理函数
    function getSpecialHandler() {
        const host = window.location.hostname;
        const path = window.location.pathname;

        const domainRules = SPECIAL_RULES[host];
        if (!domainRules) return null;

        for (const [pattern, handler] of Object.entries(domainRules)) {
            // 支持通配符 * ：将 * 替换为 .* 进行正则匹配
            let regexPattern = pattern.replace(/\*/g, '.*');
            // 确保精确匹配整个路径（从头到尾）
            const regex = new RegExp('^' + regexPattern + '$');
            if (regex.test(path)) {
                return handler;
            }
        }
        return null;
    }

    // 获取最终图片地址（优先使用自定义规则）
    function getFinalImageUrl(img, defaultSrc) {
        const handler = getSpecialHandler();
        if (handler) {
            try {
                const customUrl = handler(img, defaultSrc);
                if (customUrl && typeof customUrl === 'string') {
                    console.log('[脚本] 使用自定义地址:', customUrl);
                    return customUrl;
                }
            } catch (err) {
                console.error('[脚本] 自定义函数出错:', err);
            }
        }
        return defaultSrc;
    }

    // ================= 以下为 UI 提示和下载逻辑（与之前基本一致） =================
    function showImageIndicator(img, initialText) {
        if (activeIndicator && activeIndicator.parentNode) {
            activeIndicator.parentNode.removeChild(activeIndicator);
        }
        const rect = img.getBoundingClientRect();
        const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
        const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;

        const div = document.createElement('div');
        div.textContent = initialText;
        div.style.cssText = `
            position: absolute;
            top: ${rect.top + scrollTop}px;
            left: ${rect.left + scrollLeft}px;
            background: rgba(0,0,0,0.7);
            color: white;
            font-size: 12px;
            padding: 4px 8px;
            border-radius: 4px;
            z-index: 99999;
            pointer-events: none;
            font-family: sans-serif;
            white-space: nowrap;
        `;
        document.body.appendChild(div);
        activeIndicator = div;
        return div;
    }

    function updateIndicatorText(text) {
        if (activeIndicator) activeIndicator.textContent = text;
    }

    function removeIndicator() {
        if (activeIndicator && activeIndicator.parentNode) {
            activeIndicator.parentNode.removeChild(activeIndicator);
            activeIndicator = null;
        }
    }

    // 下载核心（支持自定义 Referer）
    function downloadImageWithReferer(img, imgUrl) {
        showImageIndicator(img, '⏳ 下载中...');

        let fullUrl;
        try {
            fullUrl = new URL(imgUrl, window.location.href).href;
        } catch (e) {
            fullUrl = imgUrl;
        }

        let filename = fullUrl.split('/').pop().split('?')[0];
        if (!filename) filename = 'image';
        if (!filename.match(/\.(jpg|jpeg|png|gif|webp|bmp)$/i)) filename += '.jpg';

        // 自定义 Referer 的配置（可选）
        const USE_CURRENT_PAGE_AS_REFERER = true;
        const CUSTOM_REFERER = 'https://example.com/';
        const referer = USE_CURRENT_PAGE_AS_REFERER ? window.location.href : CUSTOM_REFERER;

        GM_xmlhttpRequest({
            method: 'GET',
            url: fullUrl,
            headers: {
                'Referer': referer,
                'User-Agent': navigator.userAgent
            },
            responseType: 'blob',
            onload: function(resp) {
                if (resp.status >= 200 && resp.status < 300) {
                    const blob = resp.response;
                    const blobUrl = URL.createObjectURL(blob);
                    GM_download({
                        url: blobUrl,
                        name: filename,
                        saveAs: false,
                        onload: () => {
                            updateIndicatorText('✅ 下载完成');
                            img.style.opacity = '0.5';
                            setTimeout(removeIndicator, 2000);
                            URL.revokeObjectURL(blobUrl);
                        },
                        onerror: (err) => {
                            console.error('保存失败', err);
                            updateIndicatorText('❌ 保存失败');
                            setTimeout(removeIndicator, 2000);
                            URL.revokeObjectURL(blobUrl);
                        }
                    });
                } else {
                    throw new Error(`HTTP ${resp.status}`);
                }
            },
            onerror: function(err) {
                console.error('请求失败', err);
                updateIndicatorText('❌ 下载失败');
                setTimeout(removeIndicator, 2000);
            },
            ontimeout: function() {
                updateIndicatorText('⏰ 超时');
                setTimeout(removeIndicator, 2000);
            },
            timeout: 10000
        });
    }

    // ================= 图片悬停与动态绑定 =================
    function bindImageEvents(img) {
        if (img.dataset.forwardBound) return;
        img.addEventListener('mouseenter', () => { currentHoverImg = img; });
        img.addEventListener('mouseleave', () => {
            if (currentHoverImg === img) currentHoverImg = null;
        });
        img.dataset.forwardBound = 'true';

        if (img.complete) {
            img.dataset.loaded = 'true';
        } else {
            img.addEventListener('load', () => { img.dataset.loaded = 'true'; });
        }
    }

    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            mutation.addedNodes.forEach((node) => {
                if (node.nodeType === 1) {
                    if (node.tagName === 'IMG') bindImageEvents(node);
                    else if (node.querySelectorAll) node.querySelectorAll('img').forEach(bindImageEvents);
                }
            });
        });
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll('img').forEach(bindImageEvents);

    // ================= 鼠标按键监听（拦截前进键） =================
    function isDownloadable() {
        return !!(currentHoverImg && currentHoverImg.src);
    }

    document.body.addEventListener('mousedown', (e) => {
        if (e.button !== FORWARD_BUTTON) return;
        if (isDownloadable()) {
            e.preventDefault();
            e.stopPropagation();
            document.body.style.cursor = 'progress';
            setTimeout(() => { document.body.style.cursor = ''; }, 500);
        }
    });

    document.body.addEventListener('mouseup', (e) => {
        if (e.button !== FORWARD_BUTTON) return;
        if (!isDownloadable()) return;

        e.preventDefault();
        e.stopPropagation();

        const img = currentHoverImg;
        // 获取最终图片地址（先应用自定义规则）
        let finalUrl = getFinalImageUrl(img, img.src);

        if (!finalUrl) {
            updateIndicatorText('❌ 无效图片地址');
            setTimeout(removeIndicator, 1500);
            return;
        }

        // 等待懒加载图片加载完成
        if (!img.dataset.loaded && !img.complete) {
            const tempDiv = showImageIndicator(img, '⏳ 图片加载中...');
            img.addEventListener('load', () => {
                if (tempDiv.parentNode) tempDiv.parentNode.removeChild(tempDiv);
                // 加载完成后再次获取最终地址（可能动态改变）
                finalUrl = getFinalImageUrl(img, img.src);
                downloadImageWithReferer(img, finalUrl);
            }, { once: true });
        } else {
            downloadImageWithReferer(img, finalUrl);
        }
    });
})();