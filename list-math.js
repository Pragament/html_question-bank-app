// Recognize legacy plain-text formulas without treating ordinary prose as math.
export function mathSegments(text) {
    const pattern = /\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]|((?:[A-Za-z][A-Za-z0-9_]*\s*=\s*)?(?:\\[A-Za-z]+|[A-Za-z0-9{}^_+\-=*/.,|()])+)/g;
    const segments = [];
    let offset = 0;
    for (const match of text.matchAll(pattern)) {
        const latex = match[1] ?? match[2] ?? match[3];
        if (match[3] !== undefined) {
            if (!/\\(?:frac|dfrac|tfrac|sqrt|pm|times|div|sum|int|theta|pi|alpha|beta|circ)\b/.test(latex)) continue;
            let depth = 0;
            for (const char of latex) {
                if (char === '{') depth++;
                if (char === '}') depth--;
                if (depth < 0) break;
            }
            if (depth !== 0) continue;
        }
        if (!latex.trim()) continue;
        if (match.index > offset) segments.push({ text: text.slice(offset, match.index) });
        segments.push({ latex: latex.trim(), display: match[2] !== undefined });
        offset = match.index + match[0].length;
    }
    if (offset < text.length) segments.push({ text: text.slice(offset) });
    return segments;
}

export function prepareListMath(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement.closest('[data-latex],.math-token,.katex,.mermaid-token,code,pre,script,style,textarea')) nodes.push(node);
    }
    for (const node of nodes) {
        const segments = mathSegments(node.textContent);
        if (!segments.some(segment => segment.latex !== undefined)) continue;
        const fragment = document.createDocumentFragment();
        for (const segment of segments) {
            if (segment.latex === undefined) fragment.append(document.createTextNode(segment.text));
            else {
                const span = document.createElement('span');
                span.className = 'math-token';
                span.dataset.latex = segment.latex;
                span.dataset.display = segment.display ? 'block' : 'inline';
                span.textContent = segment.latex;
                fragment.append(span);
            }
        }
        node.replaceWith(fragment);
    }
}
