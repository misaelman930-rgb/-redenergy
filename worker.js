// Публичный чат RED ENERGY: сайт <-> Cloudflare Worker <-> Telegram-группа.
// Секреты (wrangler secret put): BOT_TOKEN, ADMIN_CHAT_ID, WEBHOOK_SECRET
// Привязка KV: CHAT
const MAX_MESSAGES = 100;
const MAX_TEXT = 500;
const MAX_NAME = 20;
const RATE_PER_MIN = 6;

const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'cache-control': 'no-store',
  },
});

async function loadFeed(env) {
  return (await env.CHAT.get('feed', 'json')) || { nextId: 1, messages: [] };
}
async function saveFeed(env, feed) {
  feed.messages = feed.messages.slice(-MAX_MESSAGES);
  await env.CHAT.put('feed', JSON.stringify(feed));
}
async function tg(env, text, replyTo) {
  const body = { chat_id: env.ADMIN_CHAT_ID, text };
  if (replyTo) body.reply_parameters = { message_id: replyTo };
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
const clean = (s, max) => String(s || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return json({});

    // Сайт читает ленту
    if (request.method === 'GET' && url.pathname === '/messages') {
      const feed = await loadFeed(env);
      return json({ messages: feed.messages });
    }

    // Посетитель пишет в чат
    if (request.method === 'POST' && url.pathname === '/send') {
      let data;
      try { data = await request.json(); } catch { return json({ error: 'bad json' }, 400); }
      // ловушка для ботов: скрытое поле должно быть пустым
      if (data.website) return json({ ok: true });

      const text = clean(data.text, MAX_TEXT);
      const name = clean(data.name, MAX_NAME) || 'Гость';
      if (text.length < 1) return json({ error: 'empty' }, 400);

      // простой лимит по IP: не больше RATE_PER_MIN сообщений в минуту
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const minute = Math.floor(Date.now() / 60000);
      const rlKey = `rl:${ip}:${minute}`;
      const count = Number((await env.CHAT.get(rlKey)) || 0);
      if (count >= RATE_PER_MIN) return json({ error: 'too many' }, 429);
      await env.CHAT.put(rlKey, String(count + 1), { expirationTtl: 120 });

      const feed = await loadFeed(env);
      const msg = { id: feed.nextId++, name, text, from: 'guest', ts: Date.now() };
      feed.messages.push(msg);
      await saveFeed(env, feed);
      // сообщение уходит в Telegram: там модераторы видят его номер
      await tg(env, `#${msg.id} ${name}: ${text}`);
      return json({ ok: true, id: msg.id });
    }

    // Telegram присылает сюда обновления (webhook)
    if (request.method === 'POST' && url.pathname === '/telegram') {
      if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
        return new Response('forbidden', { status: 403 });
      }
      const update = await request.json();
      const m = update.message;
      if (!m || String(m.chat.id) !== String(env.ADMIN_CHAT_ID) || !m.text) return json({ ok: true });

      // /del 12 — убрать сообщение из ленты
      const del = m.text.match(/^\/del\s+#?(\d+)/);
      if (del) {
        const feed = await loadFeed(env);
        feed.messages = feed.messages.filter(x => x.id !== Number(del[1]));
        await saveFeed(env, feed);
        await tg(env, `Сообщение #${del[1]} удалено из чата`, m.message_id);
        return json({ ok: true });
      }

      const feed = await loadFeed(env);
      // ответ на сообщение гостя: ищем номер вида #12 в тексте, на который ответили
      const quoted = m.reply_to_message && m.reply_to_message.text;
      const ref = quoted && quoted.match(/^#(\d+)/);
      const msg = {
        id: feed.nextId++,
        name: 'Команда RED ENERGY',
        text: clean(m.text, MAX_TEXT),
        from: 'team',
        replyTo: ref ? Number(ref[1]) : null,
        ts: Date.now(),
      };
      feed.messages.push(msg);
      await saveFeed(env, feed);
      return json({ ok: true });
    }

    return json({ error: 'not found' }, 404);
  },
};
