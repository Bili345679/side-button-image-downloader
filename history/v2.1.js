// ==UserScript==
// @name         侧键图片下载器
// @namespace    http://tampermonkey.net/
// @version      2.1
// @description  前进键：直接下载当前图片；后退键：标记相似图，再次按则批量下载（可切换打包/逐个）
// @author       Bili345679
// @match        *://*/*
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @grant        GM_notification
// @license      MIT
// ==/UserScript==

(function() {
    'use strict';
    // 2.1
    //  边框改为内阴影（box-shadow），不影响布局
    //  下载状态永久保留（除非被新操作覆盖）
    //  下载成功图片透明度改为30%
    //  优化金色标记清除逻辑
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

    // ========== 辅助：设置内阴影边框（box-shadow inset） ==========
    function setShadowBorder(img, color) {
        console.log(img)
        if (!img) return;
        console.log("???")
        // img.style.setProperty('box-shadow', `inset 0 0 0 2px ${color}`, 'important');
        // 备选：如果 box-shadow 仍无效，可改用 outline（取消注释下面一行，并注释上面一行）
        img.style.setProperty('outline', `5px solid ${color}`, 'important');
        img.style.setProperty('outline-offset', '-5px', 'important');
    }

    // 清除图片的阴影边框（不区分颜色）
    function clearShadowBorder(img) {
        if (img) img.style.boxShadow = '';
    }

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

    // 清除所有金色标记（只清除仍带有 goldMark 的图片）
    function clearYellowBorder() {
        markedImgList.forEach(img => {
            if (img.dataset && img.dataset.goldMark === 'true') {
                clearShadowBorder(img);
                delete img.dataset.goldMark;
            }
        });
        markedImgList = [];
        currentGenericSelector = '';
    }

    // 标记相似图片（金色内阴影 + 自定义属性）
    function markSimilarImages(img) {
        clearYellowBorder();  // 每次重新标记前清除旧标记
        const similarImgs = getSimilarImages(img);
        similarImgs.forEach(img => {
            img.dataset.goldMark = 'true';
            setShadowBorder(img, 'gold');
        });
        markedImgList = similarImgs;
        const msg = `已标记 ${markedImgList.length} 张相似图片，再次按后退键即可批量下载`;
        GM_notification({ text: msg, timeout: 2000 });
        console.log(msg);
    }

    // ========== 自定义图片获取规则（同前） ==========
    const SPECIAL_RULES = {
        "jandan.net": {
            "/pic": function(img, defaultSrc) {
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

    // ========== UI 浮动文字（永久保留，直到被新文字覆盖） ==========
    function showImageIndicator(img, text) {
        // 移除旧的指示器
        if (activeIndicator && activeIndicator.parentNode) {
            activeIndicator.parentNode.removeChild(activeIndicator);
            activeIndicator = null;
        }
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

    // ========== 单张下载核心（内阴影边框 + 永久文字） ==========
    function downloadSingleImage(img, url) {
        return new Promise((resolve, reject) => {
            // 重置图片透明度（覆盖旧状态）
            img.style.opacity = '1';
            // 移除可能存在的金色标记（避免清除时冲突）
            if (img.dataset && img.dataset.goldMark === 'true') {
                delete img.dataset.goldMark;
            }
            // 下载中：蓝色内阴影 + 文字
            setShadowBorder(img, '#00aaff');
            showImageIndicator(img, '⏳ 下载中...');

            let fullUrl;
            try { fullUrl = new URL(url, window.location.href).href; } catch(e) { fullUrl = url; }
            let filename = fullUrl.split('/').pop().split('?')[0];
            if (!filename) filename = 'image';
            if (!filename.match(/\.(jpg|jpeg|png|gif|webp|bmp)$/i)) filename += '.jpg';

            const referer = window.location.href;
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
                                // 成功：绿色内阴影 + 完成文字 + 透明度30%
                                setShadowBorder(img, '#2ecc71');
                                showImageIndicator(img, '✅ 完成');
                                img.style.opacity = '0.3';
                                resolve(blob);
                                URL.revokeObjectURL(blobUrl);
                            },
                            onerror: (err) => {
                                console.error('保存失败', err);
                                setShadowBorder(img, '#e74c3c');
                                showImageIndicator(img, '❌ 保存失败');
                                reject(err);
                                URL.revokeObjectURL(blobUrl);
                            }
                        });
                    } else {
                        throw new Error(`HTTP ${resp.status}`);
                    }
                },
                onerror: (err) => {
                    setShadowBorder(img, '#e74c3c');
                    showImageIndicator(img, '❌ 网络错误');
                    reject(err);
                },
                ontimeout: () => {
                    setShadowBorder(img, '#e74c3c');
                    showImageIndicator(img, '⏰ 超时');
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
                setShadowBorder(img, '#e74c3c');
                showImageIndicator(img, '❌ 无效地址');
                continue;
            }
            try {
                await downloadSingleImage(img, finalUrl);
            } catch (err) {
                console.error(`第${i+1}张下载失败`, err);
            }
        }
        GM_notification({ text: `逐个下载完成，成功 ${imgList.length} 张中的部分`, timeout: 3000 });
        // 清除所有金色标记（已经下载的图片如果还残留金色标记则清理）
        clearYellowBorder();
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

    // ========== 图片悬停与动态绑定 ==========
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
            }
        }
    });

    // 后退键（按钮3）：标记 / 批量下载
    document.body.addEventListener('mousedown', (e) => {
        if (e.button === BACK_BUTTON && isDownloadable()) {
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
        if (markedImgList.length > 0 && markedImgList.includes(hoveredImg)) {
            batchDownload();
        } else {
            markSimilarImages(hoveredImg);
        }
    });
})();