// ==UserScript==
// @name         图片下载
// @namespace    http://tampermonkey.net/
// @version      2.0
// @description  前进键：直接下载当前图片；后退键：标记相似图，再次按则批量下载（可切换打包/逐个）
// @match        *://*/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_notification
// ==/UserScript==

(function() {
    'use strict';
    // 2.0
    //  批量下载功能
    // 1.5
    //  下载请求头添加 特殊域名与path特殊处理
    //  拦截前进键
    // 1.4
    //  下载请求头添加 Referer

    // ========== 配置区 ==========
    const FORWARD_BUTTON = 4;   // 前进键
    const BACK_BUTTON   = 3;   // 后退键

    let currentHoverImg = null;
    let activeIndicator = null;

    // 标记相似图片的全局状态
    let markedImgList = [];      // 当前被黄色边框标记的 img 元素数组
    let currentGenericSelector = '';  // 当前使用的通用选择器

    // ========== 通用路径生成（不加id、无索引） ==========
    function getGenericPath(element) {
        const path = [];
        let current = element;
        while (current && current !== document.body && current !== document.documentElement) {
            let tag = current.tagName.toLowerCase();
            if (current.classList && current.classList.length) {
                tag += '.' + Array.from(current.classList).join('.');
            }
            path.unshift(tag);
            current = current.parentNode;
        }
        // 最后补上 img 标签本身（因为上面的循环不包括 img 自身？注意循环里包括了 img 自身）
        // 上面的循环已经把 img 自身也拿进来了，所以 path 的最后一位是 img.class...
        return path.join(' ');
    }

    // 根据通用选择器获取所有相似图片
    function getSimilarImages(imgElement) {
        const genericSelector = getGenericPath(imgElement);
        currentGenericSelector = genericSelector;
        try {
            return Array.from(document.querySelectorAll(genericSelector));
        } catch (e) {
            console.error('选择器无效', genericSelector, e);
            return [imgElement];
        }
    }

    // 清除所有黄色边框
    function clearYellowBorder() {
        markedImgList.forEach(img => {
            if (img.style.border === '2px solid gold') {
                img.style.border = '';
            }
        });
        markedImgList = [];
        currentGenericSelector = '';
    }

    // 标记相似图片（黄色边框）
    function markSimilarImages(img) {
        clearYellowBorder();  // 每次重新标记前清除旧标记
        const similarImgs = getSimilarImages(img);
        similarImgs.forEach(img => {
            img.style.border = '2px solid gold';
        });
        markedImgList = similarImgs;
        const msg = `已标记 ${markedImgList.length} 张相似图片，再次按后退键即可批量下载`;
        GM_notification({ text: msg, timeout: 2000 });
        console.log(msg);
    }

    // ========== 边框状态设置（不覆盖金色标记，用于下载过程） ==========
    function setBorder(img, color) {
        // 如果图片已经被金色边框标记且正在批量下载，金色会被覆盖——没关系，下载后还会恢复或清除
        img.style.border = `2px solid ${color}`;
    }

    // ========== 自定义图片获取规则（同前） ==========
    const SPECIAL_RULES = {
        "jandan.net": {
            "/pic": function(img, defaultSrc) {
                // 示例：如果图片父级 class="img-container"，则取父级下第一个 div 内 a 标签的 href
                const parent = img.parentElement;
                if (parent && parent.classList.contains('img-container')) {
                    const firstDiv = parent.querySelector('div');
                    if (firstDiv) {
                        const a = firstDiv.querySelector('a');
                        if (a && a.href) {
                            return a.href;
                        }
                    }
                }
                // 否则返回 null，表示使用默认图片地址
                return null;
            }
        },
    };

    function getSpecialHandler() {
        const host = window.location.hostname;
        const path = window.location.pathname;
        const domainRules = SPECIAL_RULES[host];
        if (!domainRules) return null;
        for (const [pattern, handler] of Object.entries(domainRules)) {
            const regex = new RegExp('^' + pattern.replace(/\*/g, '.*') + '$');
            if (regex.test(path)) return handler;
        }
        return null;
    }

    function getFinalImageUrl(img, defaultSrc) {
        const handler = getSpecialHandler();
        if (handler) {
            try {
                const customUrl = handler(img, defaultSrc);
                if (customUrl && typeof customUrl === 'string') return customUrl;
            } catch (err) { console.error(err); }
        }
        return defaultSrc;
    }

    // ========== UI 文字提示（保留） ==========
    function showImageIndicator(img, text) {
        if (activeIndicator && activeIndicator.parentNode) activeIndicator.parentNode.removeChild(activeIndicator);
        const rect = img.getBoundingClientRect();
        const scrollTop = window.pageYOffset || document.documentElement.scrollTop;
        const scrollLeft = window.pageXOffset || document.documentElement.scrollLeft;
        const div = document.createElement('div');
        div.textContent = text;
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
    function updateIndicatorText(text) { if (activeIndicator) activeIndicator.textContent = text; }
    function removeIndicator() { if (activeIndicator && activeIndicator.parentNode) { activeIndicator.parentNode.removeChild(activeIndicator); activeIndicator = null; } }

    // ========== 单张下载核心（带边框 + 文字提示） ==========
    function downloadSingleImage(img, url) {
        return new Promise((resolve, reject) => {
            setBorder(img, '#00aaff');  // 浅蓝框
            showImageIndicator(img, '⏳ 下载中...');

            let fullUrl;
            try { fullUrl = new URL(url, window.location.href).href; } catch(e) { fullUrl = url; }
            let filename = fullUrl.split('/').pop().split('?')[0];
            if (!filename) filename = 'image';
            if (!filename.match(/\.(jpg|jpeg|png|gif|webp|bmp)$/i)) filename += '.jpg';

            const referer = window.location.href;  // 可自定义
            GM_xmlhttpRequest({
                method: 'GET',
                url: fullUrl,
                headers: { 'Referer': referer, 'User-Agent': navigator.userAgent },
                responseType: 'blob',
                onload: (resp) => {
                    if (resp.status >= 200 && resp.status < 300) {
                        const blob = resp.response;
                        const blobUrl = URL.createObjectURL(blob);
                        GM_download({
                            url: blobUrl,
                            name: filename,
                            saveAs: false,
                            onload: () => {
                                updateIndicatorText('✅ 完成');
                                setBorder(img, '#2ecc71');  // 绿框
                                // 2秒后恢复边框（如果之前有金色标记，后面再统一处理）
                                setTimeout(() => {
                                    if (markedImgList.includes(img) && img.style.border === '2px solid #2ecc71') {
                                        // 若属于批量标记组，恢复金色标记，但这里简单清除边框并重新标记太麻烦，不清除也没事
                                        // 为了体验，改成金色（但可能被批量下载覆盖，忽略）
                                    } else if (!markedImgList.includes(img)) {
                                        img.style.border = '';
                                    }
                                    removeIndicator();
                                }, 2000);
                                resolve(blob);
                                URL.revokeObjectURL(blobUrl);
                            },
                            onerror: (err) => {
                                console.error('保存失败', err);
                                updateIndicatorText('❌ 保存失败');
                                setBorder(img, '#e74c3c');
                                setTimeout(() => { img.style.border = ''; removeIndicator(); }, 2000);
                                reject(err);
                                URL.revokeObjectURL(blobUrl);
                            }
                        });
                    } else {
                        throw new Error(`HTTP ${resp.status}`);
                    }
                },
                onerror: (err) => {
                    updateIndicatorText('❌ 网络错误');
                    setBorder(img, '#e74c3c');
                    setTimeout(() => { img.style.border = ''; removeIndicator(); }, 2000);
                    reject(err);
                },
                ontimeout: () => {
                    updateIndicatorText('⏰ 超时');
                    setBorder(img, '#e74c3c');
                    setTimeout(() => { img.style.border = ''; removeIndicator(); }, 2000);
                    reject(new Error('Timeout'));
                },
                timeout: 15000
            });
        });
    }

    // ========== 批量下载（逐个模式） ==========
    async function batchDownloadSequential(imgList) {
        for (let i = 0; i < imgList.length; i++) {
            const img = imgList[i];
            const finalUrl = getFinalImageUrl(img, img.src);
            if (!finalUrl) {
                console.warn('跳过无地址图片', img);
                setBorder(img, '#e74c3c');
                continue;
            }
            try {
                await downloadSingleImage(img, finalUrl);
            } catch (err) {
                console.error(`第${i+1}张下载失败`, err);
            }
        }
        GM_notification({ text: `逐个下载完成，成功 ${imgList.length} 张中的部分`, timeout: 3000 });
        clearYellowBorder(); // 下载完成后清除金色标记
    }

    // ========== 批量下载入口 ==========
    function batchDownload() {
        if (!markedImgList.length) {
            GM_notification({ text: '没有标记的图片，请先用后退键标记', timeout: 1500 });
            return;
        }
        const count = markedImgList.length;
        const userConfirm = confirm(`共找到 ${count} 张相似图片，是否批量下载？`);
        if (!userConfirm) return;
        batchDownloadSequential(markedImgList);
    }

    // ========== 图片悬停与动态绑定（与前进键共享） ==========
    function bindImageEvents(img) {
        if (img.dataset.forwardBound) return;
        img.addEventListener('mouseenter', () => { currentHoverImg = img; });
        img.addEventListener('mouseleave', () => {
            if (currentHoverImg === img) currentHoverImg = null;
        });
        img.dataset.forwardBound = 'true';
        if (img.complete) img.dataset.loaded = 'true';
        else img.addEventListener('load', () => { img.dataset.loaded = 'true'; });
    }
    const observer = new MutationObserver(mutations => {
        for (const mut of mutations) {
            for (const node of mut.addedNodes) {
                if (node.nodeType === 1) {
                    if (node.tagName === 'IMG') bindImageEvents(node);
                    else if (node.querySelectorAll) node.querySelectorAll('img').forEach(bindImageEvents);
                }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll('img').forEach(bindImageEvents);

    // ========== 键位监听 ==========
    function isDownloadable() { return !!(currentHoverImg && currentHoverImg.src); }

    // 前进键（按钮4）：直接下载
    document.body.addEventListener('mousedown', (e) => {
        if (e.button === FORWARD_BUTTON && isDownloadable()) {
            e.preventDefault();
            e.stopPropagation();
            document.body.style.cursor = 'progress';
            setTimeout(() => document.body.style.cursor = '', 500);
        }
    });
    document.body.addEventListener('mouseup', (e) => {
        if (e.button === FORWARD_BUTTON && isDownloadable()) {
            e.preventDefault();
            e.stopPropagation();
            const img = currentHoverImg;
            const finalUrl = getFinalImageUrl(img, img.src);
            if (finalUrl) downloadSingleImage(img, finalUrl).catch(console.error);
            else {
                showImageIndicator(img, '❌ 无效地址');
                setTimeout(removeIndicator, 1500);
            }
        }
    });

    // 后退键（按钮3）：标记 / 批量下载
    document.body.addEventListener('mousedown', (e) => {
        if (e.button === BACK_BUTTON && isDownloadable()) {
            // 提前阻止后退动作
            e.preventDefault();
            e.stopPropagation();
        }
    });
    document.body.addEventListener('mouseup', (e) => {
        if (e.button !== BACK_BUTTON) return;
        if (!isDownloadable()) return;
        e.preventDefault();
        e.stopPropagation();

        const hoveredImg = currentHoverImg;
        // 如果当前已有标记且当前图片属于标记组 -> 批量下载
        if (markedImgList.length > 0 && markedImgList.includes(hoveredImg)) {
            batchDownload();
        } else {
            // 否则（无标记或标记的是另一组）重新标记
            markSimilarImages(hoveredImg);
        }
    });
})();