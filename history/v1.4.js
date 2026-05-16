// ==UserScript==
// @name         图片前进键下载
// @namespace    http://tampermonkey.net/
// @version      1.4
// @description  鼠标悬浮图片按前进键下载，可自定义 Referer 请求头
// @match        *://*/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_info
// ==/UserScript==

(function() {
    'use strict';
    // 1.4 下载请求头添加 Referer

    const FORWARD_BUTTON = 4;
    let currentHoverImg = null;
    let activeIndicator = null;

    // ========== 可修改：你要设置的 Referer ==========
    // 设为 true 表示用当前页面的 URL 作为 Referer
    const USE_CURRENT_PAGE_AS_REFERER = true;
    // 或者固定为一个网址（例如图片服务器的根域名）
    const CUSTOM_REFERER = 'https://example.com/';

    function getReferer() {
        if (USE_CURRENT_PAGE_AS_REFERER) {
            return window.location.href;
        } else {
            return CUSTOM_REFERER;
        }
    }
    // ============================================

    // ---------- UI 提示层 ----------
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

    // ---------- 带 Referer 的下载核心 ----------
    function downloadImageWithReferer(img, imgUrl) {
        // 显示“下载中…”
        showImageIndicator(img, '⏳ 下载中...');

        let fullUrl;
        try {
            fullUrl = new URL(imgUrl, window.location.href).href;
        } catch (e) {
            fullUrl = imgUrl;
        }

        // 提取文件名
        let filename = fullUrl.split('/').pop().split('?')[0];
        if (!filename) filename = 'image';
        if (!filename.match(/\.(jpg|jpeg|png|gif|webp|bmp)$/i)) filename += '.jpg';

        // 使用 GM_xmlhttpRequest 发送带 Referer 的请求
        GM_xmlhttpRequest({
            method: 'GET',
            url: fullUrl,
            headers: {
                'Referer': getReferer(), // 自定义 Referer
                'User-Agent': navigator.userAgent // 保持和浏览器一致
            },
            responseType: 'blob',          // 直接拿 Blob
            onload: function(resp) {
                if (resp.status >= 200 && resp.status < 300) {
                    const blob = resp.response;
                    // 创建 Blob URL
                    const blobUrl = URL.createObjectURL(blob);
                    // 方式一：用 GM_download 下载 Blob URL（推荐）
                    GM_download({
                        url: blobUrl,
                        name: filename,
                        saveAs: false,
                        onload: () => {
                            updateIndicatorText('✅ 下载完成');
                            img.style.opacity = '0.5';
                            setTimeout(removeIndicator, 2000);
                            URL.revokeObjectURL(blobUrl); // 清理内存
                        },
                        onerror: (err) => {
                            console.error('GM_download 失败', err);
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
            timeout: 10000   // 10秒超时
        });
    }

    // ---------- 图片悬停与动态绑定（同之前版本，不变）----------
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

    // ---------- 鼠标按键触发 ----------
    document.body.addEventListener('mousedown', (e) => {
        if (e.button !== FORWARD_BUTTON) return;  // 不是前进键，放行

        // 检查当前悬浮的图片
        if (currentHoverImg && currentHoverImg.src) {
            // 符合下载要求：阻止前进行为
            e.preventDefault();
            e.stopPropagation();
            // 可选：给个视觉反馈，比如改变光标样式
            document.body.style.cursor = 'progress';
            setTimeout(() => { document.body.style.cursor = ''; }, 500);
        }
        // 否则（没有图片）什么都不做，让浏览器正常前进
    });

    document.body.addEventListener('mouseup', (e) => {
        if (e.button !== FORWARD_BUTTON) return;

        if (currentHoverImg && currentHoverImg.src) {
            e.preventDefault();
            e.stopPropagation();

            if (!currentHoverImg.dataset.loaded && !currentHoverImg.complete) {
                // 等待懒加载图片加载完成
                const tempDiv = showImageIndicator(currentHoverImg, '⏳ 图片加载中...');
                currentHoverImg.addEventListener('load', () => {
                    if (tempDiv.parentNode) tempDiv.parentNode.removeChild(tempDiv);
                    downloadImageWithReferer(currentHoverImg, currentHoverImg.src);
                }, { once: true });
            } else {
                downloadImageWithReferer(currentHoverImg, currentHoverImg.src);
            }
        }
    });
})();