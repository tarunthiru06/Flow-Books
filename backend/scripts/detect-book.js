#!/usr/bin/env node
/**
 * detect-book.js — test the Internet Archive book detector from the terminal.
 *
 * Usage (from the backend folder):
 *   node scripts/detect-book.js "<title>" ["<author>"] [lang] [--olid=OL123M]
 *
 * Examples:
 *   node scripts/detect-book.js "Pride and Prejudice" "Jane Austen"
 *   node scripts/detect-book.js "Don Quijote" "Cervantes" spa
 *   node scripts/detect-book.js "The Time Machine"
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { findBook } = require('../src/services/archiveBookFinder');
const { findManga } = require('../src/services/mangaDetector');

const args = process.argv.slice(2);
const flags = args.filter((a) => a.startsWith('--'));
const [title, author, lang = 'eng'] = args.filter((a) => !a.startsWith('--'));
const olid = flags.find((f) => f.startsWith('--olid='))?.split('=')[1];
const isManga = flags.includes('--manga');

if (!title) {
  console.log('Usage: node scripts/detect-book.js "<title>" ["<author>"] [lang] [--manga] [--olid=OL123M]');
  process.exit(1);
}

(async () => {
  console.log(`\n🔎 Detecting ${isManga ? 'MANGA' : 'BOOK'} "${title}"${author ? ` by ${author}` : ''} [${lang}]  (deterministic detector, no LLM)\n`);

  const r = isManga ? await findManga({ title, author, olid }) : await findBook({ title, author, lang, olid });

  const icon = { available: '✅', restricted: '🔒', not_found: '❌' }[r.status] || '•';
  console.log(`${icon} Status: ${r.status.toUpperCase()}   (${r.tookMs} ms, ${r.candidatesFound} found)`);
  if (r.query?.expectedPages) console.log(`   Expected pages (OpenLibrary): ${r.query.expectedPages}`);

  if (r.status === 'available') {
    console.log(`   Identifier : ${r.identifier}`);
    console.log(`   Title      : ${r.title}`);
    if (r.creator) console.log(`   Creator    : ${[].concat(r.creator || []).join('; ')}`);
    console.log(`   Language   : ${r.language}`);
    console.log(`   Pages      : ${r.pageCount}`);
    if (r.pdf?.url) console.log(`   PDF        : ${r.pdf.url}`);
    if (r.pages?.length) console.log(`   Chapter    : Ch. ${r.chapterNumber} (${r.pages.length} image pages)`);
    const v = r.verification;
    console.log(`   Verified by: ${v.method} — confidence ${v.confidence}`);
    console.log(`   Checks     : book=${v.correctBook} language=${v.correctLanguage} pages=${v.pageCountOk}`);
    console.log(`   Reason     : ${v.reason}`);
  } else {
    if (r.identifier) console.log(`   Identifier : ${r.identifier}`);
    console.log(`   ${r.message}`);
  }

  if (r.rejected?.length) {
    console.log('\n   Rejected candidates:');
    r.rejected.forEach((x) => console.log(`   - ${x.identifier}: ${x.reason}`));
  }
  console.log('');
})().catch((e) => {
  console.error('Detection failed:', e);
  process.exit(1);
});
