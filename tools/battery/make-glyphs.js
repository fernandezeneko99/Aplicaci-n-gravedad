#!/usr/bin/env node
'use strict';
/*
 * Genera atlas de letras reales (fuentes del sistema renderizadas por Chromium) en test/fixtures/glyphs/.
 * Cada atlas es un PNG RGBA sin fondo (como el render de alfa que hace After de una capa de texto) y un índice JSON.
 * Se ejecuta una vez; la batería solo lee los PNG.   node tools/battery/make-glyphs.js
 */
const fs = require('fs'), path = require('path'), { chromium } = require('playwright');
const OUT = path.join(__dirname, '..', '..', 'test', 'fixtures', 'glyphs');
const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789ÁÉÍÓÚÑñçü¿?¡!@#$%&*()[]{}+=<>/\\|~^.,:;\'"-_ß€£¥§¶©®';
const FONTS = [
  { id: 'dejavu-sans', css: '700 76px "DejaVu Sans"' },
  { id: 'dejavu-serif', css: '400 76px "DejaVu Serif"' },
  { id: 'free-serif-italic', css: 'italic 400 80px "FreeSerif"' },
  { id: 'inter-black', css: '900 76px "Inter"' },
  { id: 'inter-thin', css: '100 80px "Inter"' },
  { id: 'jetbrains-mono', css: '400 76px "JetBrains Mono"' },
  { id: 'courier', css: '400 80px "Courier 10 Pitch"' },
  { id: 'ipa-gothic', css: '400 72px "IPAGothic"', chars: 'あいうえおかきくけこアイウエオ日本語漢字森林雨雲龍愛水火木金土月' }
];
const CELL = 96, COLS = 16;
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch(), page = await browser.newPage();
  await page.setContent('<html><body></body></html>');
  const index = {};
  for (const f of FONTS) {
    const chars = Array.from(f.chars || CHARS), rows = Math.ceil(chars.length / COLS);
    const data = await page.evaluate(async ({ css, chars, CELL, COLS, rows }) => {
      await document.fonts.load(css, chars.join(''));
      const c = document.createElement('canvas'); c.width = CELL * COLS; c.height = CELL * rows;
      const g = c.getContext('2d'); g.font = css; g.fillStyle = '#e33'; g.textAlign = 'center'; g.textBaseline = 'middle';
      chars.forEach((ch, i) => g.fillText(ch, (i % COLS + 0.5) * CELL, (Math.floor(i / COLS) + 0.5) * CELL));
      return c.toDataURL('image/png');
    }, { css: f.css, chars, CELL, COLS, rows });
    fs.writeFileSync(path.join(OUT, f.id + '.png'), Buffer.from(data.split(',')[1], 'base64'));
    index[f.id] = { css: f.css, chars: chars.join(''), cell: CELL, cols: COLS };
  }
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
  await browser.close();
  console.log('Atlas:', Object.keys(index).join(', '));
})();
