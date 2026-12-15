---
---
{% comment %}
Syntax-highlighting bridge for microlighter code blocks.
Include via front matter:  js: [syntax-highlight, code-with-copy, microlighter/microlighter.min]
Order matters: this file prepares the DOM, code-with-copy binds the
buttons this file creates, microlighter runs last over ready blocks.
Phase order inside THIS file matters too: the copy step moves the <pre>
in the DOM, which rebases any Highlight ranges created before the move -
so tamed ranges are always built on the final DOM.
{% endcomment %}
(() => {
  document.querySelectorAll("pre > code").forEach((code) => {
    code.textContent = code.textContent;
  });

  document.querySelectorAll(".highlighter-rouge").forEach((block) => {
    const lang = [...block.classList].find((c) => c.startsWith("language-"));
    const code = block.querySelector("pre > code");
    const name = lang ? lang.slice(9) : "";
    if (code && name && !["plaintext", "text", "txt"].includes(name)) {
      code.dataset.language = name;
    }
  });

  const blocks = [...document.querySelectorAll("pre > code")];
  if (blocks.length) {
    const largest = blocks.reduce((a, b) =>
      b.textContent.length > a.textContent.length ? b : a
    );
    const pre = largest.parentElement;
    const wrap = document.createElement("div");
    wrap.className = "code-with-copy";
    pre.parentNode.insertBefore(wrap, pre);
    wrap.appendChild(pre);
    const button = document.createElement("button");
    button.className = "copy-button tonal-secondary";
    button.setAttribute("aria-label", "Copy code");
    button.dataset.key = largest.textContent;
    button.innerHTML =
      '<p class="icon outlined copy-icon">content_copy</p><p class="icon outlined check-icon">check</p>';
    wrap.appendChild(button);
    const tip = document.createElement("span");
    tip.className = "tooltip";
    tip.setAttribute("role", "status");
    tip.textContent = "Copied!";
    wrap.appendChild(tip);
  }

  if (typeof Highlight !== "undefined" && CSS.highlights) {
    const tamedFn = new Highlight();
    const tamedType = new Highlight();
    const tamedMod = new Highlight();
    const tamedBracket = new Highlight();
    const tamedDim = new Highlight();
    document.querySelectorAll("pre > code").forEach((code) => {
      if (!code.dataset.language) return;
      const text = code.textContent;
      const node = code.firstChild;
      const spans = [...text.matchAll(/"(?:[^"\\]|\\.)*"/g)].map((m) => [
        m.index,
        m.index + m[0].length,
      ]);
      const inString = (i) => spans.some(([a, b]) => i >= a && i < b);
      const add = (target, re) => {
        for (const m of text.matchAll(re)) {
          if (inString(m.index)) continue;
          const r = new Range();
          r.setStart(node, m.index);
          r.setEnd(node, m.index + m[0].length);
          target.add(r);
        }
      };
      add(tamedType, /\b[A-Z][A-Za-z0-9_]*\b/g);
      add(tamedFn, /(?<!fn )[a-z_][A-Za-z0-9_]*(?=\s*\()/g);
      add(tamedMod, /\b[a-z_][A-Za-z0-9_]*(?=\s*::)/g);
      for (const s of text.matchAll(/\buse\s[^;]*;/g)) {
        for (const id of text.slice(s.index, s.index + s[0].length)
          .matchAll(/\b[a-z_][A-Za-z0-9_]*\b/g)) {
          const idx = s.index + id.index;
          if (idx < s.index + 3 || inString(idx)) continue;
          const r = new Range();
          r.setStart(node, idx);
          r.setEnd(node, idx + id[0].length);
          tamedMod.add(r);
        }
      }
      add(tamedBracket, /[{}()[\]]/g);
      add(tamedDim, /\./g);
    });
    if (tamedFn.size) CSS.highlights.set("tamed-fn", tamedFn);
    if (tamedType.size) CSS.highlights.set("tamed-type", tamedType);
    if (tamedMod.size) CSS.highlights.set("tamed-mod", tamedMod);
    if (tamedBracket.size) CSS.highlights.set("tamed-bracket", tamedBracket);
    if (tamedDim.size) CSS.highlights.set("tamed", tamedDim);
  }
})();
