import { adminOf } from './accounts.js';
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
});
const fail = (status, error) => json({ error }, status);
const now = () => Date.now();
const id = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
const SPN = 1000;
const amount = (n) => Math.round(Number(n) * SPN);
const shown = (n) => Number(n || 0) / SPN;

async function wallet(db, userId) {
  await db.prepare('INSERT OR IGNORE INTO spinog_wallet(user_id,balance_units,updated_at) VALUES(?,0,?)').bind(userId, now()).run();
  return db.prepare('SELECT balance_units FROM spinog_wallet WHERE user_id=?').bind(userId).first();
}
async function member(db, task, userId) {
  return task && (task.creator_id === userId || task.worker_id === userId);
}
async function ledger(db, from, to, units, kind, ref) {
  await db.prepare('INSERT INTO spinog_ledger(id,from_user,to_user,amount_units,kind,reference_id,created_at) VALUES(?,?,?,?,?,?,?)')
    .bind(id(), from, to, units, kind, ref || null, now()).run();
}
async function publicTask(db, row) {
  const creator = await db.prepare('SELECT nick FROM user WHERE id=?').bind(row.creator_id).first();
  const worker = row.worker_id ? await db.prepare('SELECT nick FROM user WHERE id=?').bind(row.worker_id).first() : null;
  return { id: row.id, title: row.title, description: row.description, reward: shown(row.reward_units),
    status: row.status, creator: creator?.nick || 'Пользователь', worker: worker?.nick || null,
    isCreator: false, createdAt: row.created_at };
}
async function price(db) {
  return db.prepare('SELECT price_kopecks,updated_at FROM spinog_market_state WHERE id=1').first();
}
async function recalcPrice(db) {
  const rows = await db.prepare('SELECT price_kopecks FROM spinog_market_quotes WHERE created_at>? ORDER BY created_at DESC LIMIT 50')
    .bind(now() - 7 * 86400000).all();
  if (!rows.results?.length) return price(db);
  const values = rows.results.map(x => Number(x.price_kopecks)).sort((a,b)=>a-b);
  const mid = Math.floor(values.length / 2);
  const median = values.length % 2 ? values[mid] : Math.round((values[mid-1]+values[mid])/2);
  await db.prepare('UPDATE spinog_market_state SET price_kopecks=?,updated_at=? WHERE id=1').bind(median,now()).run();
  return price(db);
}
async function taskAccess(db, taskId, userId) {
  const task = await db.prepare('SELECT * FROM spinog_tasks WHERE id=?').bind(taskId).first();
  return await member(db, task, userId) ? task : null;
}

export async function handleSpinog(request, env, getIdentity) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (!p.startsWith('/api/spinog/')) return null;
  const who = await getIdentity();
  if (!who?.user) return fail(401, 'Войдите в CHEATLAB, чтобы пользоваться Spinog.');
  if (who.ban) return fail(403, 'Аккаунт временно ограничен.');
  const db = env.DB;
  const userId = who.user.id;
  const read = async () => { try { return await request.json(); } catch { return {}; } };

  if (p === '/api/spinog/overview' && request.method === 'GET') {
    const w = await wallet(db,userId);
    const bank = await db.prepare('SELECT reserve_units FROM spinog_bank WHERE id=1').first();
    const market = await price(db);
    const quotes = await db.prepare('SELECT q.side,q.price_kopecks,q.created_at,u.nick FROM spinog_market_quotes q JOIN user u ON u.id=q.user_id ORDER BY q.created_at DESC LIMIT 12').all();
    const history = await db.prepare('SELECT l.id,l.amount_units,l.kind,l.created_at,l.from_user,l.to_user,uf.nick AS from_nick,ut.nick AS to_nick FROM spinog_ledger l LEFT JOIN user uf ON uf.id=l.from_user LEFT JOIN user ut ON ut.id=l.to_user WHERE l.from_user=? OR l.to_user=? ORDER BY l.created_at DESC LIMIT 25').bind(userId,userId).all();
    return json({ symbol:'₷',ticker:'SPN',balance:shown(w?.balance_units),bankReserve:shown(bank?.reserve_units),
      priceRub:Number(market?.price_kopecks || 90)/100,priceUpdatedAt:market?.updated_at || 0,
      quotes:quotes.results || [],ledger:(history.results || []).map(x=>({...x,amount:shown(x.amount_units)})),
      isAdmin:adminOf(env,userId),simulation:true });
  }

  if (p === '/api/spinog/admin/mint' && request.method === 'POST') {
    if (!adminOf(env,userId)) return fail(403,'Только администратор может выпускать стартовые SPN.');
    const b=await read(); const target=String(b.userId||userId).slice(0,40); const units=amount(b.amount);
    if (!target || !Number.isSafeInteger(units) || units<SPN || units>100000000) return fail(400,'Укажите пользователя и сумму от 1 до 100000 SPN.');
    const exists=await db.prepare('SELECT id FROM user WHERE id=?').bind(target).first();
    if (!exists) return fail(404,'Пользователь не найден.');
    await wallet(db,target);
    await db.prepare('UPDATE spinog_wallet SET balance_units=balance_units+?,updated_at=? WHERE user_id=?').bind(units,now(),target).run();
    await ledger(db,null,target,units,'admin_mint',null);
    return json({ok:true,amount:shown(units)});
  }

  if (p === '/api/spinog/market/quote' && request.method === 'POST') {
    const b = await read(); const side = b.side === 'sell' ? 'sell' : b.side === 'buy' ? 'buy' : '';
    const priceK = Math.round(Number(b.priceRub) * 100);
    if (!side || !Number.isInteger(priceK) || priceK < 1 || priceK > 10000000) return fail(400,'Укажите корректную цену и сторону.');
    const recent = await db.prepare('SELECT created_at FROM spinog_market_quotes WHERE user_id=? ORDER BY created_at DESC LIMIT 1').bind(userId).first();
    if (recent && now() - Number(recent.created_at) < 60000) return fail(429,'Подождите минуту перед следующей заявкой.');
    await db.prepare('INSERT INTO spinog_market_quotes(id,user_id,side,price_kopecks,created_at) VALUES(?,?,?,?,?)')
      .bind(id(),userId,side,priceK,now()).run();
    const market = await recalcPrice(db);
    return json({ok:true,priceRub:Number(market.price_kopecks)/100});
  }

  if (p === '/api/spinog/tasks' && request.method === 'GET') {
    const rows = await db.prepare("SELECT * FROM spinog_tasks WHERE status IN ('open','active','submitted') OR creator_id=? OR worker_id=? ORDER BY created_at DESC LIMIT 60").bind(userId,userId).all();
    const tasks = [];
    for (const row of rows.results || []) { const t=await publicTask(db,row); t.isCreator=row.creator_id===userId; t.isWorker=row.worker_id===userId; tasks.push(t); }
    return json({tasks});
  }

  if (p === '/api/spinog/tasks' && request.method === 'POST') {
    const b=await read(); const title=String(b.title||'').trim().slice(0,100); const description=String(b.description||'').trim().slice(0,2000);
    const units=amount(b.reward);
    if(title.length<4 || !Number.isSafeInteger(units) || units<SPN || units>100000000) return fail(400,'Название от 4 символов, награда от 1 SPN.');
    await wallet(db,userId);
    const debit=await db.prepare('UPDATE spinog_wallet SET balance_units=balance_units-?,updated_at=? WHERE user_id=? AND balance_units>=?')
      .bind(units,now(),userId,units).run();
    if(!(debit.meta?.changes>0)) return fail(409,'Недостаточно SPN для резервирования награды.');
    const taskId=id();
    await db.prepare('INSERT INTO spinog_tasks(id,creator_id,title,description,reward_units,status,created_at,updated_at) VALUES(?,?,?,?,?,"open",?,?)')
      .bind(taskId,userId,title,description,units,now(),now()).run();
    await ledger(db,userId,null,units,'task_escrow',taskId);
    return json({ok:true,taskId},201);
  }

  const claim=p.match(/^\/api\/spinog\/tasks\/([a-f0-9]{20})\/claim$/);
  if(claim && request.method==='POST'){
    const task=await db.prepare('SELECT * FROM spinog_tasks WHERE id=?').bind(claim[1]).first();
    if(!task) return fail(404,'Задание не найдено.');
    if(task.creator_id===userId) return fail(400,'Нельзя взять собственное задание.');
    const r=await db.prepare("UPDATE spinog_tasks SET worker_id=?,status='active',updated_at=? WHERE id=? AND status='open' AND worker_id IS NULL")
      .bind(userId,now(),claim[1]).run();
    if(!(r.meta?.changes>0)) return fail(409,'Задание уже занято.');
    return json({ok:true});
  }
  const cancel=p.match(/^\/api\/spinog\/tasks\/([a-f0-9]{20})\/cancel$/);
  if(cancel && request.method==='POST'){
    const task=await taskAccess(db,cancel[1],userId);
    if(!task || task.creator_id!==userId || task.status!=='open') return fail(403,'Отменить можно только своё свободное задание.');
    const r=await db.prepare("UPDATE spinog_tasks SET status='cancelled',updated_at=? WHERE id=? AND creator_id=? AND status='open'").bind(now(),task.id,userId).run();
    if(!(r.meta?.changes>0)) return fail(409,'Задание уже изменилось.');
    await wallet(db,userId);
    await db.prepare('UPDATE spinog_wallet SET balance_units=balance_units+?,updated_at=? WHERE user_id=?').bind(task.reward_units,now(),userId).run();
    await ledger(db,null,userId,task.reward_units,'task_refund',task.id);
    return json({ok:true});
  }
  const submit=p.match(/^\/api\/spinog\/tasks\/([a-f0-9]{20})\/submit$/);
  if(submit && request.method==='POST'){
    const task=await taskAccess(db,submit[1],userId);
    if(!task || task.worker_id!==userId || task.status!=='active') return fail(403,'Нельзя отправить это задание.');
    await db.prepare("UPDATE spinog_tasks SET status='submitted',updated_at=? WHERE id=? AND status='active'").bind(now(),task.id).run();
    return json({ok:true});
  }
  const complete=p.match(/^\/api\/spinog\/tasks\/([a-f0-9]{20})\/complete$/);
  if(complete && request.method==='POST'){
    const task=await taskAccess(db,complete[1],userId);
    if(!task || task.creator_id!==userId || task.status!=='submitted' || !task.worker_id) return fail(403,'Задание ещё не отправлено исполнителем.');
    const r=await db.prepare("UPDATE spinog_tasks SET status='completed',updated_at=? WHERE id=? AND status='submitted'").bind(now(),task.id).run();
    if(!(r.meta?.changes>0)) return fail(409,'Задание уже закрыто.');
    await wallet(db,task.worker_id);
    await db.prepare('UPDATE spinog_wallet SET balance_units=balance_units+?,updated_at=? WHERE user_id=?').bind(task.reward_units,now(),task.worker_id).run();
    await ledger(db,null,task.worker_id,task.reward_units,'task_reward',task.id);
    return json({ok:true});
  }
  const messages=p.match(/^\/api\/spinog\/tasks\/([a-f0-9]{20})\/messages$/);
  if(messages && request.method==='GET'){
    const task=await taskAccess(db,messages[1],userId);
    if(!task) return fail(403,'Чат доступен только участникам задания.');
    const rows=await db.prepare('SELECT m.id,m.body,m.created_at,u.nick,m.sender_id FROM spinog_task_messages m JOIN user u ON u.id=m.sender_id WHERE m.task_id=? ORDER BY m.created_at ASC LIMIT 200').bind(task.id).all();
    return json({messages:rows.results||[]});
  }
  if(messages && request.method==='POST'){
    const task=await taskAccess(db,messages[1],userId); const b=await read(); const body=String(b.body||'').trim();
    if(!task || !body || body.length>2000) return fail(400,'Сообщение пустое или слишком длинное.');
    const mid=id(); await db.prepare('INSERT INTO spinog_task_messages(id,task_id,sender_id,body,created_at) VALUES(?,?,?,?,?)').bind(mid,task.id,userId,body,now()).run();
    return json({ok:true,id:mid},201);
  }
  return fail(404,'Неизвестный раздел Spinog.');
}

/** Called by the Worker cron. One SPN enters the bank reserve once per UTC day. */
export async function issueDailyBankUnit(db) {
  const day=new Date().toISOString().slice(0,10);
  const r=await db.prepare('INSERT OR IGNORE INTO spinog_daily_issue(issue_day,amount_units,created_at) VALUES(?,?,?)').bind(day,SPN,now()).run();
  if(r.meta?.changes>0) await db.prepare('UPDATE spinog_bank SET reserve_units=reserve_units+?,updated_at=? WHERE id=1').bind(SPN,now()).run();
}
