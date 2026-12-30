// A real page supplies Elanor's theme and loads the standalone Web facet's global styles.
import assert from "node:assert/strict";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { BROWSER_SKIP, DESKTOP, openPage, owner } from "@earendil-works/pi-roam/v1/testing";

for (const colorScheme of ["light", "dark"] as const) {
  it(`uses ${colorScheme} theme colors and the panel width, not the desktop width`, { skip: BROWSER_SKIP }, async (t) => {
    const page = await openPage({
      plugins: [fileURLToPath(new URL("../", import.meta.url))],
      as: owner, viewport: DESKTOP, colorScheme, leaveOut: ["ssh"],
    }, context);
    t.after(() => page.close(context));
    await page.open("/?app=pi.coding.app");
    await page.browser.wait(`document.querySelector('.forge-ui-rail') !== null`);
    const result = await page.browser.evaluate(`(() => {
      const panel = document.createElement('main');
      panel.dataset.forgePanel = '';
      panel.innerHTML = '<div data-forge-split><aside><button disabled>文件 File 42</button></aside><section><input></section></div>';
      document.body.append(panel);
      try {
        const split = panel.firstElementChild;
        const columns = [360, 1000].map(width => {
          panel.style.width = width + 'px';
          return getComputedStyle(split).gridTemplateColumns.split(' ').length;
        });
        const style = getComputedStyle(panel);
        const button = getComputedStyle(panel.querySelector('button'));
        const input = getComputedStyle(panel.querySelector('input'));
        const rgb = color => color.match(/\\d+/g).slice(0, 3).map(Number);
        const luminance = color => rgb(color).map(c => c / 255).map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
          .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
        const fg = luminance(style.color), bg = luminance(style.backgroundColor);
        return { columns, dark: bg < fg, contrast: (Math.max(fg, bg) + .05) / (Math.min(fg, bg) + .05) >= 4.5,
          numbers: style.fontVariantNumeric, disabled: Number(button.opacity) < 1,
          controls: button.borderRadius === input.borderRadius && parseFloat(input.minHeight) > 0 };
      } finally { panel.remove(); }
    })()`);
    assert.deepEqual(result, { columns: [1, 2], dark: colorScheme === "dark", contrast: true,
      numbers: "tabular-nums", disabled: true, controls: true });
    assert.deepEqual(page.browser.errors, []);
  });
}
