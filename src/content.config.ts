import { defineCollection } from 'astro:content';
import sanitizeHtml, { type Attributes } from 'sanitize-html';
import { getToolboxItems } from './lib/notion';

// READMEの中の見出しのidが、ページ側のid(lightbox など)と重ならないようにする
const ID_PREFIX = 'readme-';

// コードブロックの右上に置くコピーボタン。押した時の動きは配布ページ(toolbox/[slug].astro)に書く
const COPY_BUTTON = `<button type="button" data-copy class="group absolute top-2 right-2 inline-flex size-9 cursor-pointer items-center justify-center rounded-sm border border-ink/15 bg-surface text-ink-soft transition-colors duration-150 hover:border-ink/35 hover:text-ink [.no-js_&]:hidden">
  <i class="fa-regular fa-copy group-data-copied:hidden" aria-hidden="true"></i>
  <i class="fa-solid fa-check hidden text-accent-text group-data-copied:inline-block" aria-hidden="true"></i>
  <span class="sr-only" aria-live="polite">コードをコピー</span>
</button>`;

// READMEの中の相対パスは、GitHubと同じくリポジトリの一番上を基準にする
function resolveUrl(url: string, base: string): string {
  return URL.parse(url.replace(/^\/(?!\/)/, ''), base)?.href ?? '';
}

function readmeToSafeHtml(html: string, repo: string): string {
  return sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'img', 'input', 'details', 'summary', 'del', 'ins'],
    allowedAttributes: {
      '*': ['id', 'align'],
      a: ['href', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'loading', 'style'],
      input: [{ name: 'type', values: ['checkbox'] }, 'checked', 'disabled'],
      ol: ['start'],
      pre: ['tabindex'],
      td: ['colspan', 'rowspan', 'style'],
      th: ['colspan', 'rowspan', 'style'],
    },
    allowedStyles: { '*': { 'text-align': [/^(left|center|right)$/] }, img: { height: [/^\d+px$/] } },
    allowedSchemes: ['https', 'http', 'mailto'],
    // ページの見出し(ツール名)と重なるため、READMEのh1は載せない
    exclusiveFilter: ({ tag }) => tag === 'h1',
    transformTags: {
      a: (tagName, { href, name, id = name }) => {
        const attribs: Attributes = id ? { id } : {};
        if (href?.startsWith('#')) attribs.href = `#${ID_PREFIX}${href.slice(1)}`;
        else if (href) {
          attribs.href = resolveUrl(href, `https://github.com/${repo}/blob/HEAD/`);
          if (attribs.href.startsWith('http')) Object.assign(attribs, { target: '_blank', rel: 'noopener noreferrer' });
        }
        return { tagName, attribs };
      },
      img: (tagName, { __astro_image_: astroImage, ...rest }) => {
        // Markdown記法の相対パスの画像は、Astroが後で差し替えるための目印(JSON)に置き換えている
        const { src = '', alt = '', title, width, height }: Attributes = astroImage ? JSON.parse(astroImage) : rest;
        const attribs: Attributes = {
          src: resolveUrl(src, `https://raw.githubusercontent.com/${repo}/HEAD/`),
          alt,
          loading: 'lazy',
        };
        if (title) attribs.title = title;
        if (width) attribs.width = width;
        // Tailwindの初期スタイル(height: auto)が属性より優先されるため、高さだけの指定はstyleで効かせる
        else if (height) attribs.style = `height:${parseInt(height)}px`;
        return { tagName, attribs };
      },
      input: (tagName, attribs) => ({ tagName, attribs: { ...attribs, disabled: '' } }),
      // 横にはみ出したコードを、キーボードでもスクロールできるようにする
      pre: (tagName) => ({ tagName, attribs: { tabindex: '0' } }),
      '*': (tagName, attribs) => ({
        tagName,
        attribs: attribs.id ? { ...attribs, id: ID_PREFIX + attribs.id } : attribs,
      }),
    },
  })
    .replace(/<table[^>]*>/g, '<div class="readme-table" role="region" aria-label="表" tabindex="0">$&')
    .replaceAll('</table>', '</table></div>')
    .replace(/<pre[^>]*>/g, `<div class="readme-code">${COPY_BUTTON}$&`)
    .replaceAll('</pre>', '</pre></div>');
}

// ツールボックスの配布ページに載せるREADME。Markdownの変換はWorkers上(ページの生成)では動かないため、
// Node.jsで動くコンテンツコレクションの読み込み時に済ませる
const toolboxReadme = defineCollection({
  loader: {
    name: 'toolbox-readme',
    load: async ({ store, renderMarkdown, logger }) => {
      // 前回のビルドの内容が残っていると、消えたREADMEを載せ続けてしまう
      store.clear();
      const items = await getToolboxItems();
      await Promise.all(
        items.map(async ({ id, distribution }) => {
          if (!distribution) return;
          const { repo } = distribution;
          try {
            // GitHubのAPIは回数制限(1時間60回)をビルド環境の他の利用者と分け合うため、ファイルを直接読む
            const res = await fetch(`https://raw.githubusercontent.com/${repo}/HEAD/README.md`, {
              signal: AbortSignal.timeout(10_000),
            });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            // Astroは画像のURLをdecodeURIに通すため、「95%-green」のような裸の % があると変換全体が失敗する
            const markdown = (await res.text()).replace(/!\[[^\]]*\]\([^)\s]*/g, (image) => image.replace(/%(?![\da-f]{2})/gi, '%25'));
            const { html } = await renderMarkdown(markdown);
            store.set({ id, data: {}, rendered: { html: readmeToSafeHtml(html, repo) } });
          } catch (err) {
            // ツール1件の不調でサイト全体の更新を止めない。ページ側でGitHubへ案内する
            logger.warn(`READMEを取得できませんでした (${repo}): ${err}`);
          }
        }),
      );
    },
  },
});

export const collections = { toolboxReadme };
