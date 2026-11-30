// Читает публичный Telegram-канал через t.me/s/<канал> и пишет news.json.
// Запускается GitHub Actions по расписанию. Канал должен быть публичным.
import { writeFile, readFile } from 'node:fs/promises';

const CHANNEL = process.env.TG_CHANNEL || 'your_channel'; // без @
const LIMIT = 20;

const decode = s => s
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
  .trim();

const html = await (await fetch(`https://t.me/s/${CHANNEL}`, {
  headers: { 'user-agent': 'Mozilla/5.0 (compatible; redenergy-site)' },
})).text();

const blocks = html.split('tgme_widget_message_wrap').slice(1);
const posts = [];
for (const b of blocks) {
  const id = (b.match(/data-post="[^/]+\/(\d+)"/) || [])[1];
  const textMatch = b.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/);
  const date = (b.match(/<time[^>]*datetime="([^"]+)"/) || [])[1];
  if (!id || !textMatch) continue;
  posts.push({
    id: Number(id),
    text: decode(textMatch[1]),
    date,
    url: `https://t.me/${CHANNEL}/${id}`,
  });
}

posts.sort((a, b) => b.id - a.id);
const out = { updated: new Date().toISOString(), channel: CHANNEL, posts: posts.slice(0, LIMIT) };

// не перезаписываем файл, если постов нет (например, канал временно недоступен)
if (posts.length === 0) {
  console.log('Постов не найдено, news.json не меняем');
  process.exit(0);
}
await writeFile('news.json', JSON.stringify(out, null, 2) + '\n', 'utf8');
console.log(`Сохранено постов: ${out.posts.length}`);
