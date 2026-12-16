function validWeek(s){if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s))return false;const d=new Date(s+'T00:00:00Z');return !isNaN(d)&&d.toISOString().slice(0,10)===s&&d.getUTCDay()===1;}
function canEditReport(u,r){return ['Curator','Head','Dep'].includes(u.role)|| (u.role==='INTS' && r.report_type==='main' && r.checked_by===u.discord_id);}
function canDeleteReport(u,r){return ['Curator','Head','Dep'].includes(u.role)||(u.role==='INTS'&&r.report_type==='main'&&r.checked_by===u.discord_id);}

/* =========================================
   PM OS — SERVER API v1.6.0
   Created by A & A Mercury
   ========================================= */

const roles = [
    'Pending', 'INTS', 'Dep', 'Head', 'Curator'
];

const appPermissions = {
    '/apps/announcements.html': ['Curator','Head','Dep'],
    '/apps/regulation.html': ['Curator','Head','Dep','INTS'],
    '/apps/weekly-reports.html': ['Curator','Head','Dep','INTS'],
    '/apps/calculator.html': [
        'Curator', 'Head', 'Dep', 'INTS'
    ],
    '/apps/settings.html': [
        'Curator', 'Head', 'Dep', 'INTS'
    ],
    '/apps/instructor-calculator.html': [
        'Curator', 'Head', 'Dep'
    ],
    '/apps/employees.html': [
        'Curator', 'Head', 'Dep', 'INTS'
    ]
};

const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'SAMEORIGIN'
};

const random = () => Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    x => x.toString(16).padStart(2, '0')
).join('');

async function hash(s) {
    return Array.from(
        new Uint8Array(
            await crypto.subtle.digest(
                'SHA-256',
                new TextEncoder().encode(s)
            )
        ),
        x => x.toString(16).padStart(2, '0')
    ).join('');
}

const cookie = (name, value, age) =>
    `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

const json = (data, status = 200) =>
    Response.json(data, { status, headers });

function redirect(url, cookies = []) {

    const h = new Headers({
        ...headers,
        Location: url
    });

    for (const c of cookies) {
        h.append('Set-Cookie', c);
    }

    return new Response(null, {
        status: 303,
        headers: h
    });
}

function readCookie(req, name) {

    return (req.headers.get('Cookie') || '')
        .split(';')
        .map(x => x.trim())
        .find(x => x.startsWith(name + '='))
        ?.slice(name.length + 1) || '';
}

function canAccess(path, role) {

    return Object.hasOwn(appPermissions, path)
        && appPermissions[path].includes(role);
}

function getAppPath(path) {

    const normalized = path.replace(/\/$/, '');

    if (Object.hasOwn(appPermissions, normalized)) {
        return normalized;
    }

    if (
        Object.hasOwn(
            appPermissions,
            normalized + '.html'
        )
    ) {
        return normalized + '.html';
    }

    return null;
}

/* =========================================
   ПРОВЕРКА ИГРОВОГО ИМЕНИ
   ========================================= */

function normalizeGameName(value) {

    if (typeof value !== 'string') {
        return null;
    }

    const name = value
        .normalize('NFC')
        .trim()
        .replace(/\s+/g, ' ');

    if (name.length < 3 || name.length > 64) {
        return null;
    }

    const pattern =
        /^[A-Za-z]+(?:[-'][A-Za-z]+)*(?: [A-Za-z]+(?:[-'][A-Za-z]+)*)+$/;

    return pattern.test(name) ? name : null;
}

function profileCompleted(user) {
    return !!normalizeGameName(user?.game_name);
}

/* =========================================
   ВЫДАЧА HTML-ФАЙЛОВ
   ========================================= */

async function serveAsset(req, env, path) {

    const assetUrl = new URL(req.url);

    assetUrl.pathname = path;
    assetUrl.search = '';

    const response = await env.ASSETS.fetch(
        new Request(assetUrl.toString(), {
            method: req.method
        })
    );

    const h = new Headers(response.headers);

    for (const [key, value] of Object.entries(headers)) {
        h.set(key, value);
    }

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: h
    });
}

/* =========================================
   ПРОВЕРКА СЕССИИ
   ========================================= */

async function current(req, env) {

    const token = readCookie(req, 'pm_session');

    if (!/^[a-f0-9]{64}$/.test(token)) {
        return null;
    }

    const u = await env.DB.prepare(`
        SELECT
            u.discord_id,
            u.username,
            u.display_name,
            u.game_name,
            u.static_id,
            u.avatar,
            u.role,
            u.created_at,
            u.last_login
        FROM sessions s
        JOIN users u
            ON u.discord_id = s.discord_id
        WHERE s.token_hash = ?
        AND s.expires_at > ?
        AND u.is_blocked = 0
    `).bind(
        await hash(token),
        Math.floor(Date.now() / 1000)
    ).first();

    if (u) {

        if (u.discord_id === env.CURATOR_ID) {
            u.role = 'Curator';
            const testRole = readCookie(req, 'pm_test_role');
            if (roles.includes(testRole)) u.role = testRole;

        } else if (u.role === 'Curator') {
            u.role = 'Pending';
        }

        if (!roles.includes(u.role)) {
            u.role = 'Pending';
        }
    }

    return u;
}

/* =========================================
   СТРАНИЦА ЗАПРЕТА ДОСТУПА
   ========================================= */

function forbiddenPage() {

    return new Response(`
        <!DOCTYPE html>
        <html lang="ru">
        <head>
            <meta charset="UTF-8">
            <meta name="viewport"
                  content="width=device-width, initial-scale=1.0">

            <title>PM OS — Доступ запрещён</title>

            <style>
                body {
                    margin: 0;
                    min-height: 100vh;
                    display: grid;
                    place-items: center;
                    background: #0b1728;
                    color: #eef4ff;
                    font-family: Arial, sans-serif;
                    text-align: center;
                }

                main {
                    padding: 30px;
                }

                h1 {
                    color: #d3b77d;
                }

                p {
                    color: #a4b5c9;
                    line-height: 1.7;
                }

                a {
                    display: inline-block;
                    padding: 12px 24px;
                    margin-top: 15px;
                    color: #d3b77d;
                    border: 1px solid #d3b77d;
                    border-radius: 10px;
                    text-decoration: none;
                }
            </style>
        </head>

        <body>
            <main>

                <div style="font-size:48px">🔒</div>

                <h1>Доступ запрещён</h1>

                <p>
                    Ваша должность не предусматривает
                    доступ к данному приложению.
                </p>

                <a href="/" target="_top">
                    Рабочий стол
                </a>

            </main>
        </body>
        </html>
    `, {
        status: 403,
        headers: {
            ...headers,
            'Content-Type': 'text/html; charset=utf-8'
        }
    });
}

/* =========================================
   ОСНОВНОЙ СЕРВЕР
   ========================================= */

export default {

    async fetch(req, env) {

        try {

            const url = new URL(req.url);
            const path = url.pathname;
            const method = req.method;

            const isRead =
                method === 'GET' || method === 'HEAD';

            /* ПРОВЕРКА СЕРВЕРА */

            if (path === '/health' && method === 'GET') {

                await env.DB.prepare(
                    'SELECT COUNT(*) AS n FROM roles'
                ).first();

                const columns = await env.DB.prepare(
                    'PRAGMA table_info(users)'
                ).all();

                return json({
                    service: 'PM OS',
                    version: '1.11.7',
                    status: 'ok',
                    database: 'connected',

                    configuration: !!(
                        env.DISCORD_CLIENT_ID &&
                        env.DISCORD_CLIENT_SECRET &&
                        env.DISCORD_REDIRECT_URI &&
                        env.CURATOR_ID
                    ),

                    assets: !!env.ASSETS,

                    game_profile: columns.results.some(
                        column => column.name === 'game_name'
                    ),

                    required_profile: true
                });
            }

            /* ВХОД ЧЕРЕЗ DISCORD */

            if (
                path === '/auth/login' &&
                method === 'GET'
            ) {

                const state = random();

                const target = new URL(
                    'https://discord.com/oauth2/authorize'
                );

                target.search = new URLSearchParams({
                    client_id: env.DISCORD_CLIENT_ID,
                    redirect_uri: env.DISCORD_REDIRECT_URI,
                    response_type: 'code',
                    scope: 'identify',
                    state: state
                }).toString();

                return redirect(target.toString(), [
                    cookie('pm_state', state, 600)
                ]);
            }

            /* ВОЗВРАЩЕНИЕ ИЗ DISCORD */

            if (
                path === '/auth/callback' &&
                method === 'GET'
            ) {

                const state = readCookie(req, 'pm_state');

                if (
                    !state ||
                    state !== url.searchParams.get('state') ||
                    !url.searchParams.get('code')
                ) {

                    return redirect('/login', [
                        cookie('pm_state', '', 0)
                    ]);
                }

                const tokenResponse = await fetch(
                    'https://discord.com/api/v10/oauth2/token',
                    {
                        method: 'POST',

                        headers: {
                            'Content-Type':
                                'application/x-www-form-urlencoded'
                        },

                        body: new URLSearchParams({
                            client_id: env.DISCORD_CLIENT_ID,
                            client_secret: env.DISCORD_CLIENT_SECRET,
                            grant_type: 'authorization_code',
                            code: url.searchParams.get('code'),
                            redirect_uri: env.DISCORD_REDIRECT_URI
                        })
                    }
                );

                if (!tokenResponse.ok) {
                    return json({
                        error: 'Discord token exchange failed'
                    }, 502);
                }

                const token = await tokenResponse.json();

                const profileResponse = await fetch(
                    'https://discord.com/api/v10/users/@me',
                    {
                        headers: {
                            Authorization:
                                'Bearer ' + token.access_token
                        }
                    }
                );

                if (!profileResponse.ok) {
                    return json({
                        error: 'Discord profile request failed'
                    }, 502);
                }

                const p = await profileResponse.json();

                if (!p.id || !p.username) {
                    return json({
                        error: 'Invalid Discord profile'
                    }, 502);
                }

                const role = p.id === env.CURATOR_ID
                    ? 'Curator'
                    : 'Pending';

                const session = random();

                const expiry =
                    Math.floor(Date.now() / 1000) + 86400;

                const oldSession =
                    readCookie(req, 'pm_session');

                const statements = [

                    env.DB.prepare(`
                        INSERT INTO users (
                            discord_id,
                            username,
                            display_name,
                            avatar,
                            role,
                            last_login
                        )

                        VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)

                        ON CONFLICT(discord_id)
                        DO UPDATE SET
                            username = excluded.username,
                            display_name = excluded.display_name,
                            avatar = excluded.avatar,
                            last_login = CURRENT_TIMESTAMP,

                            role = CASE
                                WHEN excluded.role = 'Curator'
                                    THEN 'Curator'

                                WHEN users.role = 'Curator'
                                    THEN 'Pending'

                                ELSE users.role
                            END
                    `).bind(
                        p.id,
                        p.username,
                        p.global_name || p.username,
                        p.avatar || null,
                        role
                    ),

                    env.DB.prepare(`
                        DELETE FROM sessions
                        WHERE expires_at <= ?
                    `).bind(
                        Math.floor(Date.now() / 1000)
                    )
                ];

                if (/^[a-f0-9]{64}$/.test(oldSession)) {

                    statements.push(
                        env.DB.prepare(`
                            DELETE FROM sessions
                            WHERE token_hash = ?
                        `).bind(
                            await hash(oldSession)
                        )
                    );
                }

                statements.push(

                    env.DB.prepare(`
                        INSERT INTO sessions (
                            token_hash,
                            discord_id,
                            expires_at
                        )

                        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM users WHERE discord_id = ? AND is_blocked = 0)
                    `).bind(
                        await hash(session),
                        p.id,
                        expiry,
                        p.id
                    )
                );

                await env.DB.batch(statements);
                const account = await env.DB.prepare('SELECT is_blocked FROM users WHERE discord_id = ?').bind(p.id).first();
                if (account?.is_blocked) return redirect('/login?blocked=1', [cookie('pm_state','',0),cookie('pm_session','',0)]);

                return redirect('/', [
                    cookie('pm_state', '', 0),
                    cookie('pm_session', session, 86400), cookie('pm_test_role','',0)
                ]);
            }

            /* ТЕКУЩИЙ ПОЛЬЗОВАТЕЛЬ */

            const u = await current(req, env);

            /* =================================
               ЭКРАН АВТОРИЗАЦИИ
               ================================= */

            if (
                isRead &&
                ['/login', '/login.html', '/login/']
                    .includes(path)
            ) {

                if (u && !profileCompleted(u)) {
                    return redirect('/profile');
                }

                if (u && u.role !== 'Pending') {
                    return redirect('/');
                }

                return serveAsset(req, env, '/login');
            }

            /* =================================
               ИГРОВОЙ ПРОФИЛЬ
               ================================= */

            if (
                isRead &&
                ['/profile', '/profile.html', '/profile/']
                    .includes(path)
            ) {

                if (!u) {
                    return redirect('/login');
                }

                return serveAsset(req, env, '/profile');
            }

            /* =================================
               РАБОЧИЙ СТОЛ
               ================================= */

            if (
                isRead &&
                ['/', '/index', '/index.html']
                    .includes(path)
            ) {

                if (!u) {
                    return redirect('/login');
                }

                if (!profileCompleted(u)) {
                    return redirect('/profile');
                }

                if (u.role === 'Pending') {
                    return redirect('/login');
                }

                return serveAsset(req, env, '/');
            }

            /* =================================
               ЗАЩИТА ПРИЛОЖЕНИЙ
               ================================= */

            if (
                path.startsWith('/apps/') &&
                isRead
            ) {

                if (!u) {
                    return redirect('/login');
                }

                if (!profileCompleted(u)) {
                    return redirect('/profile');
                }

                const appPath = getAppPath(path);

                if (!appPath) {
                    return json({
                        error: 'Application not found'
                    }, 404);
                }

                if (!canAccess(appPath, u.role)) {
                    return forbiddenPage();
                }

                return serveAsset(
                    req,
                    env,
                    appPath.replace(/\.html$/, '')
                );
            }

            if (isRead && /^\/wallpapers\/(dark|light)\/[1-5](-thumb)?\.webp$/.test(path)) {
                if (!u || !profileCompleted(u) || u.role === 'Pending') return json({error:'Forbidden'},403);
                return serveAsset(req, env, path);
            }

            /* ЗАЩИТА API */

            if (!u) {
                return json({
                    error: 'Unauthorized'
                }, 401);
            }

            if (
                method === 'POST' &&
                req.headers.get('Origin') !== url.origin && !(path === '/auth/logout' && req.headers.get('Sec-Fetch-Site') === 'same-origin' && [null,'null'].includes(req.headers.get('Origin')))
            ) {
                return json({
                    error: 'Invalid origin'
                }, 403);
            }

            if (path === '/api/test-role' && method === 'POST') {
                if (u.discord_id !== env.CURATOR_ID) return json({error:'Forbidden'},403);
                const body = await req.json().catch(()=>null);
                if (!roles.includes(body?.role)) return json({error:'Invalid role'},400);
                const h = new Headers(headers);
                h.append('Set-Cookie', cookie('pm_test_role', body.role === 'Curator' ? '' : body.role, body.role === 'Curator' ? 0 : 86400));
                return Response.json({ok:true}, {headers:h});
            }

            /* =================================
               ПОЛУЧЕНИЕ ПРОФИЛЯ
               ================================= */

            if (
                path === '/api/me' &&
                method === 'GET'
            ) {

                const completed = profileCompleted(u);

                return json({

                    user: u,
                    can_test_roles: u.discord_id === env.CURATOR_ID,

                    profile_completed: completed,

                    apps: {
                        manageAnnouncements: u.role==='Curator',
                        announcements: completed && canAccess('/apps/announcements.html',u.role),
                        regulation: completed && canAccess('/apps/regulation.html',u.role),
                        weeklyReports: completed && canAccess('/apps/weekly-reports.html', u.role),

                        calculator:
                            completed && canAccess(
                                '/apps/calculator.html',
                                u.role
                            ),

                        instructorCalculator:
                            completed && canAccess(
                                '/apps/instructor-calculator.html',
                                u.role
                            ),

                        employees:
                            completed && canAccess(
                                '/apps/employees.html',
                                u.role
                            ),

                        settings:
                            completed && canAccess(
                                '/apps/settings.html',
                                u.role
                            )
                    }
                });
            }

            /* =================================
               СОХРАНЕНИЕ ИГРОВОГО ИМЕНИ
               ================================= */

            if (
                path === '/api/profile' &&
                method === 'POST'
            ) {

                let b;

                try {
                    b = await req.json();

                } catch {
                    return json({
                        error: 'Некорректный запрос'
                    }, 400);
                }

                const gameName =
                    normalizeGameName(b?.game_name);

                if (!gameName) {

                    return json({
                        error:
                            'Укажите имя и фамилию персонажа латинскими буквами. От 3 до 64 символов.'
                    }, 400);
                }

                const staticId = b.static_id === undefined ? u.static_id : String(b.static_id).trim();
                if (staticId && !/^\d{1,20}$/.test(staticId)) return json({error:'Static ID должен содержать от 1 до 20 цифр'},400);
                if (staticId) {
                    const duplicate = await env.DB.prepare('SELECT discord_id FROM users WHERE static_id=? AND discord_id<>?').bind(staticId,u.discord_id).first();
                    if (duplicate) return json({error:'Этот Static ID уже привязан к другому аккаунту'},409);
                }
                await env.DB.prepare(`
                    UPDATE users
                    SET game_name = ?, static_id = ?
                    WHERE discord_id = ?
                `).bind(
                    gameName,
                    staticId || null,
                    u.discord_id
                ).run();

                return json({
                    ok: true,
                    message: 'Игровое имя сохранено',
                    game_name: gameName,
                    profile_completed: true
                });
            }

            /* =================================
               ВЫХОД ИЗ АККАУНТА
               ================================= */

            if (
                path === '/auth/logout' &&
                method === 'POST'
            ) {

                await env.DB.prepare(`
                    DELETE FROM sessions
                    WHERE token_hash = ?
                `).bind(
                    await hash(
                        readCookie(req, 'pm_session')
                    )
                ).run();

                return redirect('/login', [
                    cookie('pm_session', '', 0), cookie('pm_test_role','',0)
                ]);
            }

            /* ОБЯЗАТЕЛЬНЫЙ ИГРОВОЙ ПРОФИЛЬ */

            if (!profileCompleted(u)) {
                return json({
                    error: 'Profile required',
                    redirect: '/profile'
                }, 403);
            }



            if(path==='/api/tasks'){
                if(!['Curator','Head','Dep'].includes(u.role))return json({error:'Нет доступа'},403);
                const db=env.DB, curator=u.role==='Curator';
                const manager=curator||u.role==='Head';
                const allowedRoles=curator?['Head','Dep']:['Dep'];
                if(method==='GET'){
                    await syncTaskRoles(db);
                    const tasks=(await db.prepare("SELECT t.* FROM curator_tasks t WHERE ?=1 OR (?=1 AND t.author_id=?) OR EXISTS (SELECT 1 FROM curator_task_recipients r WHERE r.task_id=t.id AND r.discord_id=? AND (r.individual=1 OR EXISTS (SELECT 1 FROM curator_task_roles tr JOIN users uu ON uu.discord_id=r.discord_id AND uu.role=tr.role WHERE tr.task_id=r.task_id))) ORDER BY t.created_at DESC").bind(curator?1:0,manager?1:0,u.discord_id,u.discord_id).all()).results.map(t=>({...t,managed:curator||(manager&&t.author_id===u.discord_id)}));
                    const recipients=[],comments=[];
                    for(const t of tasks){
                        recipients.push(...(await db.prepare('SELECT * FROM curator_task_recipients WHERE task_id=? AND (?=1 OR discord_id=?)').bind(t.id,t.managed?1:0,u.discord_id).all()).results);
                        comments.push(...(await db.prepare('SELECT c.*, COALESCE(c.author_name,u.game_name,u.username,c.discord_id) AS display_author, COALESCE(c.author_role,u.role,\'—\') AS display_role FROM curator_task_comments c LEFT JOIN users u ON u.discord_id=c.discord_id WHERE c.task_id=? ORDER BY c.id').bind(t.id).all()).results);
                    }
                    const people=manager?(await db.prepare("SELECT discord_id,game_name,static_id,role FROM users WHERE role IN ('Head','Dep') AND is_blocked=0 AND game_name IS NOT NULL ORDER BY role,game_name").all()).results.filter(x=>allowedRoles.includes(x.role)):[];
                    return json({curator,manager,tasks,recipients,comments,people,me:u.discord_id});
                }
                if(method!=='POST')return json({error:'Метод запрещён'},405);
                const b=await req.json().catch(()=>null);if(!b)return json({error:'Некорректный запрос'},400);
                if(b.action==='create'&&manager){
                    if(typeof b.title!=='string'||typeof b.body!=='string'||!b.title.trim()||!b.body.trim()||b.title.length>150||b.body.length>5000||!Array.isArray(b.ids)||!Array.isArray(b.roles))return json({error:'Проверьте поля'},400);
                    const people=(await db.prepare("SELECT discord_id,game_name,static_id,role FROM users WHERE role IN ('Head','Dep') AND is_blocked=0 AND game_name IS NOT NULL").all()).results.filter(x=>allowedRoles.includes(x.role)&&(b.ids.includes(x.discord_id)||b.roles.includes(x.role)));
                    const roles=[...new Set(b.roles.filter(x=>allowedRoles.includes(x)))];
                    if(!people.length&&!roles.length)return json({error:'Выберите получателей'},400);
                    const key=crypto.randomUUID();
                    await db.batch([db.prepare('INSERT INTO curator_tasks(id,title,body,author_name,author_id,author_role) VALUES(?,?,?,?,?,?)').bind(key,b.title.trim(),b.body.trim(),u.game_name,u.discord_id,u.role),...roles.map(role=>db.prepare('INSERT INTO curator_task_roles(task_id,role) VALUES(?,?)').bind(key,role)),...people.map(x=>db.prepare('INSERT INTO curator_task_recipients(task_id,discord_id,game_name,static_id,role,individual) VALUES(?,?,?,?,?,?)').bind(key,x.discord_id,x.game_name,x.static_id,x.role,b.ids.includes(x.discord_id)?1:0)),...taskNotice(db,u,people.map(x=>x.discord_id),'Новое поручение',b.title.trim())]);
                    return json({ok:true});
                }
                if(manager&&b.action==='delete'){const task=await db.prepare('SELECT author_id FROM curator_tasks WHERE id=?').bind(String(b.id)).first();if(!task||(!curator&&task.author_id!==u.discord_id))return json({error:'Нет доступа'},403);await db.batch([db.prepare('DELETE FROM curator_task_comments WHERE task_id=?').bind(String(b.id)),db.prepare('DELETE FROM curator_task_recipients WHERE task_id=?').bind(String(b.id)),db.prepare('DELETE FROM curator_task_roles WHERE task_id=?').bind(String(b.id)),db.prepare('DELETE FROM curator_tasks WHERE id=?').bind(String(b.id))]);return json({ok:true});}
                await syncTaskRoles(db);
                const taskId=String(b.id||'');
                const task=await db.prepare('SELECT * FROM curator_tasks WHERE id=?').bind(taskId).first();
                if(!task)return json({error:'Поручение не найдено'},404);
                const r=await db.prepare('SELECT * FROM curator_task_recipients WHERE task_id=? AND discord_id=? AND (individual=1 OR EXISTS (SELECT 1 FROM curator_task_roles tr JOIN users uu ON uu.discord_id=curator_task_recipients.discord_id AND uu.role=tr.role WHERE tr.task_id=curator_task_recipients.task_id))').bind(taskId,u.discord_id).first();
                const own=task.author_id===u.discord_id;
                if(!curator&&!own&&!r)return json({error:'Нет доступа'},403);
                if(b.action==='editTask'){
                    if(!own||!manager)return json({error:'Нет доступа'},403);
                    if(typeof b.title!=='string'||typeof b.body!=='string'||!b.title.trim()||!b.body.trim()||b.title.length>150||b.body.length>5000)return json({error:'Проверьте поля'},400);
                    await db.batch([db.prepare('UPDATE curator_tasks SET title=?,body=?,edited_at=CURRENT_TIMESTAMP WHERE id=?').bind(b.title.trim(),b.body.trim(),taskId),...taskNotice(db,u,await taskTargets(db,taskId),'Поручение изменено',b.title.trim())]);return json({ok:true});
                }
                if(b.action==='view'&&r){await db.prepare('UPDATE curator_task_recipients SET viewed_at=COALESCE(viewed_at,CURRENT_TIMESTAMP) WHERE task_id=? AND discord_id=?').bind(taskId,u.discord_id).run();return json({ok:true});}
                if(['editComment','deleteComment'].includes(b.action)){
                    if(b.action==='editComment'&&(typeof b.text!=='string'||!b.text.trim()||b.text.length>5000))return json({error:'Введите комментарий'},400);
                    const args=[Number(b.commentId),taskId,u.discord_id];
                    const result=await (b.action==='editComment'?db.prepare('UPDATE curator_task_comments SET content=?,edited_at=CURRENT_TIMESTAMP WHERE id=? AND task_id=? AND discord_id=?').bind(b.text.trim(),...args):db.prepare('DELETE FROM curator_task_comments WHERE id=? AND task_id=? AND discord_id=?').bind(...args)).run();
                    return result.meta.changes?json({ok:true}):json({error:'Комментарий не найден'},404);
                }
                if(b.action==='comment'||b.action==='complete'){
                    if(b.action==='complete'&&!r)return json({error:'Нет доступа'},403);
                    if(typeof b.text!=='string'||!b.text.trim()||b.text.length>5000)return json({error:'Введите комментарий или результат'},400);
                    let reply=null,replyAuthor=null;
                    if(b.replyTo!=null){const parent=await db.prepare('SELECT id,discord_id FROM curator_task_comments WHERE id=? AND task_id=?').bind(Number(b.replyTo),taskId).first();if(!parent)return json({error:'Комментарий не найден'},404);reply=parent.id;replyAuthor=parent.discord_id;}
                    const statements=[db.prepare('INSERT INTO curator_task_comments(task_id,discord_id,content,reply_to,author_name,author_role) VALUES(?,?,?,?,?,?)').bind(taskId,u.discord_id,b.text.trim(),reply,u.game_name||u.username,u.role)];
                    if(r)statements.push(db.prepare('UPDATE curator_task_recipients SET viewed_at=COALESCE(viewed_at,CURRENT_TIMESTAMP) WHERE task_id=? AND discord_id=?').bind(taskId,u.discord_id));
                    if(b.action==='complete')statements.push(db.prepare('UPDATE curator_task_recipients SET done=1,completed_at=COALESCE(completed_at,CURRENT_TIMESTAMP) WHERE task_id=? AND discord_id=?').bind(taskId,u.discord_id));
                    const targets=await taskTargets(db,taskId);
                    const recipients=own||curator?targets:[task.author_id];
                    if(curator&&!own)recipients.push(task.author_id);
                    if(replyAuthor&&[task.author_id,...targets].includes(replyAuthor))recipients.push(replyAuthor);
                    if(replyAuthor&&replyAuthor!==u.discord_id&&recipients.includes(replyAuthor))statements.push(...taskNotice(db,u,[replyAuthor],'Ответ на ваш комментарий',task.title,b.text.trim()));
                    const others=recipients.filter(id=>id!==replyAuthor);
                    statements.push(...taskNotice(db,u,others,b.action==='complete'?'Поручение выполнено':'Новый комментарий',task.title,b.text.trim()));
                    await db.batch(statements);return json({ok:true});
                }
                return json({error:'Недопустимое действие'},400);
            }

            if (path === '/api/wallpapers') {
                if (!profileCompleted(u) || u.role === 'Pending') return json({error:'Forbidden'},403);
                const db=env.DB;
                if(method==='GET') {
                    const row=await db.prepare('SELECT dark,light FROM wallpaper_preferences WHERE discord_id=?').bind(u.discord_id).first();
                    return json(row || {dark:0,light:0});
                }
                if(method==='POST') {
                    const b=await req.json().catch(()=>null);
                    if(!b || !['dark','light'].includes(b.theme) || !Number.isInteger(b.id) || b.id<0 || b.id>5) return json({error:'Недопустимые обои'},400);
                    const col=b.theme==='dark'?'dark':'light';
                    await db.prepare(`INSERT INTO wallpaper_preferences(discord_id,${col}) VALUES(?,?) ON CONFLICT(discord_id) DO UPDATE SET ${col}=excluded.${col}`).bind(u.discord_id,b.id).run();
                    return json({ok:true});
                }
                return json({error:'Method not allowed'},405);
            }

            if (path === '/api/app-layout') {
                if (!['Curator','Head','Dep','INTS'].includes(u.role)) return json({error:'Нет доступа'},403);
                const db=env.DB;
                if(method==='GET'){
                    const row=await db.prepare('SELECT app_order FROM app_layout_preferences WHERE discord_id=? AND role=?').bind(u.discord_id,u.role).first();
                    return json({order:row?JSON.parse(row.app_order):[]});
                }
                if(method!=='POST')return json({error:'Method not allowed'},405);
                const b=await req.json().catch(()=>null);
                const allowed=['calculator','instructorCalculator','weeklyReports','employees','regulation','announcements','settings'];
                if(!b||!Array.isArray(b.order)||b.order.length>allowed.length||new Set(b.order).size!==b.order.length||b.order.some(x=>!allowed.includes(x)))return json({error:'Некорректный порядок'},400);
                await db.prepare('INSERT INTO app_layout_preferences(discord_id,role,app_order) VALUES(?,?,?) ON CONFLICT(discord_id,role) DO UPDATE SET app_order=excluded.app_order').bind(u.discord_id,u.role,JSON.stringify(b.order)).run();
                return json({ok:true});
            }
            if (path === '/api/desktop') {
                const allowed = ({Curator:['week','news','notes','leaders','bonus','health'],Head:['week','news','notes','leaders','bonus'],Dep:['week','news','notes','pending'],INTS:['week','norm','checks','trend','bosses','favorites','notes']})[u.role];
                const required = u.role==='INTS'?['week']:['week','news'];
                if (!allowed) return json({error:'Нет доступа'},403);
                const db=env.DB;
                if(method==='POST'){
                    const b=await req.json().catch(()=>null);
                    if(!b)return json({error:'Некорректный запрос'},400);
                    if(b.action==='preferences'){
                        if(!Array.isArray(b.widgets)||b.widgets.some(x=>!allowed.includes(x))||required.some(x=>!b.widgets.includes(x))||new Set(b.widgets).size!==b.widgets.length||!['compact','standard'].includes(b.size))return json({error:'Недопустимые настройки'},400);
                        await db.prepare('INSERT INTO desktop_preferences(discord_id,role,widgets,widget_size) VALUES(?,?,?,?) ON CONFLICT(discord_id,role) DO UPDATE SET widgets=excluded.widgets,widget_size=excluded.widget_size,updated_at=CURRENT_TIMESTAMP').bind(u.discord_id,u.role,JSON.stringify(b.widgets),b.size).run();
                    }else if(b.action==='notes'){
                        if(typeof b.content!=='string'||b.content.length>10000)return json({error:'До 10000 символов'},400);
                        await db.prepare('INSERT INTO personal_notes(discord_id,content) VALUES(?,?) ON CONFLICT(discord_id) DO UPDATE SET content=excluded.content,updated_at=CURRENT_TIMESTAMP').bind(u.discord_id,b.content).run();
                    }else return json({error:'Неизвестное действие'},400);
                    return json({ok:true});
                }
                if(method!=='GET')return json({error:'Method not allowed'},405);
                const pref=await db.prepare('SELECT widgets,widget_size FROM desktop_preferences WHERE discord_id=? AND role=?').bind(u.discord_id,u.role).first();
                const notes=await db.prepare('SELECT content FROM personal_notes WHERE discord_id=?').bind(u.discord_id).first();
                if(allowed.includes('news'))await syncTaskRoles(db);
                const news=allowed.includes('news')?(await db.prepare(u.role==='Curator'?"SELECT t.id,t.title,COUNT(r.discord_id) AS total,COALESCE(SUM(r.done),0) AS done FROM curator_tasks t JOIN curator_task_recipients r ON r.task_id=t.id GROUP BY t.id ORDER BY t.id DESC LIMIT 10":"SELECT t.id,t.title,r.done FROM curator_tasks t JOIN curator_task_recipients r ON r.task_id=t.id WHERE r.discord_id=? AND (r.individual=1 OR EXISTS (SELECT 1 FROM curator_task_roles tr JOIN users uu ON uu.discord_id=r.discord_id AND uu.role=tr.role WHERE tr.task_id=r.task_id)) ORDER BY r.done,t.id DESC LIMIT 10").bind(...(u.role==='Curator'?[]:[u.discord_id])).all()).results:[];
                const day=new Date(new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'})+'T00:00:00Z');day.setUTCDate(day.getUTCDate()-(day.getUTCDay()+6)%7);const week=day.toISOString().slice(0,10);
                const saved=pref?JSON.parse(pref.widgets).filter(x=>allowed.includes(x)):allowed.slice(0,4);
                const data={allowed,required,widgets:[...required.filter(x=>!saved.includes(x)),...saved],size:pref?.widget_size||'compact',notes:notes?.content||'',news,week,user:{game_name:u.game_name,static_id:u.static_id,role:u.role}};
                if(allowed.includes('leaders')){data.leaders=(await db.prepare('SELECT game_name,total_points FROM weekly_reports WHERE week_start=? AND norm_completed=1 ORDER BY total_points DESC LIMIT 5').bind(week).all()).results;data.bonus=await db.prepare('SELECT COUNT(*) AS n,COALESCE(SUM(total_points),0) AS points FROM weekly_reports WHERE week_start=? AND norm_completed=1').bind(week).first();}
                if(allowed.includes('pending'))data.pending=(await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='Pending' AND is_blocked=0").first()).n;
                if(allowed.includes('health'))data.health={version:'1.11.7',api:true,db:true};
                if(u.role==='INTS'){
                    data.norm=u.static_id?await db.prepare("SELECT total_points,instructor_points,norm_completed FROM weekly_reports WHERE static_id=? AND week_start=? AND report_type='instructor'").bind(u.static_id,week).first():null;
                    data.trend=u.static_id?(await db.prepare("SELECT week_start,total_points FROM weekly_reports WHERE static_id=? AND report_type='instructor' AND week_start<=? ORDER BY week_start DESC LIMIT 6").bind(u.static_id,week).all()).results:[];
                    data.checks=await db.prepare('SELECT COUNT(*) AS n,COALESCE(SUM(norm_completed),0) AS passed FROM weekly_reports WHERE checked_by=? AND week_start=?').bind(u.discord_id,week).first();
                    data.bosses=(await db.prepare("SELECT game_name,role FROM users WHERE role IN ('Curator','Head','Dep') AND is_blocked=0 ORDER BY CASE role WHEN 'Curator' THEN 0 WHEN 'Head' THEN 1 ELSE 2 END,game_name").all()).results;
                    data.favorites=(await db.prepare('SELECT i.item_id FROM regulation_favorites f JOIN regulation_items i ON i.item_id=f.item_id WHERE f.discord_id=? ORDER BY i.sort_order LIMIT 20').bind(u.discord_id).all()).results;
                }
                return json(data);
            }

            if (path === '/api/notifications') {
                if (!['Curator','Head','Dep','INTS'].includes(u.role)) return json({error:'Forbidden'},403);
                const db=env.DB;
                const visible="e.title<>'Объявление руководства' AND ((e.audience<>'task_private' AND (?='Curator' OR e.audience='all' OR (e.audience='managers' AND ? IN ('Head','Dep')))) OR e.target=?) AND (e.created_at >= (SELECT created_at FROM users WHERE discord_id=?) OR ?='Curator')";
                const args=[u.role,u.role,u.discord_id,u.discord_id,u.role];
                // Completed requests no longer belong to the active inbox.
                const active=visible+" AND (e.title<>'Новая заявка' OR EXISTS(SELECT 1 FROM users x WHERE x.discord_id=e.target AND x.role='Pending' AND x.is_blocked=0)) AND (e.title<>'На согласовании' OR EXISTS(SELECT 1 FROM regulation_proposals p WHERE p.item_id=e.detail AND p.author_id=e.target AND p.created_at=e.created_at AND p.status='pending')) AND NOT (e.title='Решение по согласованию' AND EXISTS(SELECT 1 FROM regulation_proposals p WHERE p.item_id || ' · ' || p.status=e.detail AND p.author_id=e.target AND p.reviewed_at=e.created_at AND p.reviewed_by=?))";
                const activeArgs=[...args,u.discord_id];
                if(method==='POST') {
                    const b=await req.json().catch(()=>null);
                    if(!b || (b.all!==true && !Number.isSafeInteger(b.id)))return json({error:'Invalid request'},400);
                    const scope=typeof b.app==='string'?' AND e.app=?':'';
                    await db.prepare('INSERT OR IGNORE INTO notification_reads(discord_id,event_id) SELECT ?,e.id FROM notification_events e WHERE '+visible+scope+(b.all===true?'':' AND e.id=?')).bind(u.discord_id,...args,...(scope?[b.app]:[]),...(b.all===true?[]:[b.id])).run();
                    return json({ok:true});
                }
                if(method!=='GET')return json({error:'Method not allowed'},405);
                if(new URL(req.url).searchParams.get('history')==='1'){
                    const history=await db.prepare('SELECT e.id,e.app,e.title,e.detail,e.created_at,CASE WHEN r.event_id IS NULL THEN 0 ELSE 1 END AS read FROM notification_events e LEFT JOIN notification_reads r ON r.event_id=e.id AND r.discord_id=? WHERE '+visible+' ORDER BY e.id DESC LIMIT 100').bind(u.discord_id,...args).all();
                    return json({events:history.results});
                }
                const unread=active+' AND NOT EXISTS(SELECT 1 FROM notification_reads r WHERE r.event_id=e.id AND r.discord_id=?)';
                // Evaluate the visibility and unread predicates once for both the inbox and badges.
                const result=await db.prepare(`WITH inbox AS MATERIALIZED (
                    SELECT e.id,e.app,e.title,e.detail,e.created_at
                    FROM notification_events e WHERE ${unread}
                ), recent AS (
                    SELECT * FROM inbox ORDER BY id DESC LIMIT 100
                )
                SELECT 'event' AS kind,id,app,title,detail,created_at,NULL AS total FROM recent
                UNION ALL
                SELECT 'count',NULL,app,NULL,NULL,NULL,COUNT(*) FROM inbox GROUP BY app
                `).bind(...activeArgs,u.discord_id).all();
                const events=result.results.filter(x=>x.kind==='event').sort((a,b)=>b.id-a.id).map(({kind,total,...event})=>({...event,read:0}));
                const counts=Object.fromEntries(result.results.filter(x=>x.kind==='count').map(x=>[x.app,x.total]));
                const tasks={};
                if(['Curator','Head','Dep'].includes(u.role)) tasks.employees=(await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='Pending' AND is_blocked=0").first()).n;
                if(u.role==='Curator') tasks.regulation=(await db.prepare("SELECT COUNT(*) AS n FROM regulation_proposals WHERE status='pending'").first()).n;
                return json({events,counts,tasks});
            }

            if (path === '/api/regulation') {
                if (!canAccess('/apps/regulation.html',u.role)) return json({error:'Нет доступа'},403);
                const editor=['Curator','Head'].includes(u.role), curator=u.role==='Curator';
                const db=env.DB;
                if(method==='GET') {
                    const items=await db.prepare('SELECT * FROM regulation_items ORDER BY sort_order').all();
                    const favorites=await db.prepare('SELECT item_id FROM regulation_favorites WHERE discord_id=?').bind(u.discord_id).all();
                    const proposals=editor?await db.prepare('SELECT * FROM regulation_proposals WHERE status=\'pending\' AND (?=1 OR author_id=?) ORDER BY id DESC').bind(curator?1:0,u.discord_id).all():{results:[]};
                    const id=url.searchParams.get('history');
                    const history=id?await db.prepare('SELECT * FROM regulation_history WHERE item_id=? ORDER BY revision DESC').bind(id).all():{results:[]};
                    return json({items:items.results,favorites:favorites.results.map(x=>x.item_id),proposals:proposals.results,history:history.results,editor,curator});
                }
                if(method!=='POST') return json({error:'Method not allowed'},405);
                const b=await req.json().catch(()=>null);
                if(!b) return json({error:'Некорректный запрос'},400);
                if(b.action==='favorite') {
                    if(typeof b.item_id!=='string'||typeof b.enabled!=='boolean')return json({error:'Некорректный запрос'},400);
                    if(b.enabled) await db.prepare('INSERT OR IGNORE INTO regulation_favorites(discord_id,item_id) SELECT ?,item_id FROM regulation_items WHERE item_id=?').bind(u.discord_id,b.item_id).run();
                    else await db.prepare('DELETE FROM regulation_favorites WHERE discord_id=? AND item_id=?').bind(u.discord_id,b.item_id).run();
                    return json({ok:true});
                }
                if(!editor)return json({error:'Нет полномочий'},403);
                if(b.action==='reject') {
                    if(!curator)return json({error:'Нет полномочий'},403);
                    const r=await db.prepare("UPDATE regulation_proposals SET status='rejected',reviewed_at=CURRENT_TIMESTAMP,reviewed_by=? WHERE id=? AND status='pending'").bind(u.discord_id,b.id).run();
                    return r.meta.changes?json({ok:true}):json({error:'Предложение уже рассмотрено'},409);
                }
                let itemId=b.item_id, revision=b.revision, body=b.body, author=u.discord_id, proposal=null;
                if(b.action==='approve') {
                    if(!curator)return json({error:'Нет полномочий'},403);
                    proposal=await db.prepare("SELECT * FROM regulation_proposals WHERE id=? AND status='pending'").bind(b.id).first();
                    if(!proposal)return json({error:'Предложение уже рассмотрено'},409);
                    itemId=proposal.item_id;revision=proposal.base_revision;body=proposal.body;author=proposal.author_id;
                } else if(b.action==='restore') {
                    if(!curator)return json({error:'Нет полномочий'},403);
                    const h=await db.prepare('SELECT body FROM regulation_history WHERE item_id=? AND revision=?').bind(itemId,b.old_revision).first();
                    if(!h)return json({error:'Редакция не найдена'},404);body=h.body;
                } else if(b.action!=='edit')return json({error:'Неизвестное действие'},400);
                if(typeof itemId!=='string'||!Number.isInteger(revision)||typeof body!=='string'||!body.trim()||body.length>20000)return json({error:'Проверьте текст и редакцию'},400);
                body=body.trim();
                if(!curator){
                    const r=await db.prepare('INSERT INTO regulation_proposals(item_id,base_revision,body,author_id,author_name) SELECT item_id,revision,?,?,? FROM regulation_items WHERE item_id=? AND revision=?').bind(body,u.discord_id,u.game_name,itemId,revision).run();
                    return r.meta.changes?json({ok:true}):json({error:'Редакция изменилась, обновите страницу'},409);
                }
                const guard=proposal?" AND EXISTS (SELECT 1 FROM regulation_proposals WHERE id=? AND status='pending')":'';
                const args=proposal?[proposal.id]:[];
                const statements=[db.prepare('INSERT OR IGNORE INTO regulation_history(item_id,revision,body,author_id,published_by,published_at) SELECT item_id,revision,body,updated_by,updated_by,updated_at FROM regulation_items WHERE item_id=? AND revision=?'+guard).bind(itemId,revision,...args),db.prepare('INSERT INTO regulation_history(item_id,revision,body,author_id,published_by) SELECT item_id,revision+1,?,?,? FROM regulation_items WHERE item_id=? AND revision=?'+guard).bind(body,author,u.discord_id,itemId,revision,...args),db.prepare('UPDATE regulation_items SET body=?,revision=revision+1,updated_by=?,updated_at=CURRENT_TIMESTAMP WHERE item_id=? AND revision=?'+guard).bind(body,author,itemId,revision,...args)];
                if(proposal)statements.push(db.prepare("UPDATE regulation_proposals SET status='approved',reviewed_at=CURRENT_TIMESTAMP,reviewed_by=? WHERE id=? AND status='pending' AND changes()=1").bind(u.discord_id,proposal.id));
                const results=await db.batch(statements);
                return results[2].meta.changes?json({ok:true}):json({error:'Редакция изменилась, обновите страницу'},409);
            }

            if (path === '/api/seniority' && method === 'POST') {
                if (!['Curator','Head','Dep','INTS'].includes(u.role)) return json({error:'Нет доступа'},403);
                const b=await req.json().catch(()=>null), sid=String(b?.static_id??''), date=String(b?.date??'');
                const d=new Date(date+'T00:00:00Z');
                if (!/^\d{1,20}$/.test(sid)||!/^\d{4}-\d{2}-\d{2}$/.test(date)||isNaN(d)||d.toISOString().slice(0,10)!==date) return json({error:'Некорректная дата или Static ID'},400);
                const row=await env.DB.prepare('SELECT id FROM weekly_reports WHERE static_id=? AND norm_completed=1 LIMIT 1').bind(sid).first();
                if(!row)return json({error:'Отчёт не найден'},404);
                await env.DB.prepare('INSERT INTO employee_seniority(static_id,service_date) VALUES (?,?) ON CONFLICT(static_id) DO UPDATE SET service_date=excluded.service_date').bind(sid,date).run();
                return json({ok:true});
            }
            if (path === '/api/weekly-reports') {
                if (!canAccess('/apps/weekly-reports.html',u.role)) return json({error:'Нет доступа'},403);
                if (method === 'GET') {
                    const week = url.searchParams.get('week');
                    if (!validWeek(week)) return json({error:'Некорректная неделя'},400);
                    const rows = await env.DB.prepare('SELECT r.*, s.service_date FROM weekly_reports r LEFT JOIN employee_seniority s ON s.static_id=r.static_id WHERE r.week_start=? ORDER BY r.total_points DESC').bind(week).all();
                    const roster = await env.DB.prepare("SELECT game_name,static_id FROM users WHERE role='INTS' AND is_blocked=0 ORDER BY game_name").all();
                    return json({reports:rows.results.map(r=>({...r,can_edit:canEditReport(u,r),can_delete:canDeleteReport(u,r)})),instructors:roster.results});
                }
                if (method === 'POST') {
                    const b = await req.json().catch(()=>null);
                    if (!b) return json({error:'Некорректный запрос'},400);
                    const old = b.id ? await env.DB.prepare('SELECT * FROM weekly_reports WHERE id=?').bind(b.id).first() : null;
                    if (b.id && !old) return json({error:'Отчёт не найден'},404);
                    if (b.action === 'delete') {
                        if (!old || !canDeleteReport(u,old)) return json({error:'Нет полномочий'},403);
                        await env.DB.prepare('DELETE FROM weekly_reports WHERE id=?').bind(old.id).run();
                        return json({ok:true});
                    }
                    if (old && !canEditReport(u,old)) return json({error:'Нет полномочий'},403);
                    const type = b.report_type;
                    if (!['main','instructor'].includes(type) || (type==='instructor' && u.role==='INTS') || (old && old.report_type!==type)) return json({error:'Нет полномочий или неверный тип'},403);
                    const name=normalizeGameName(b.game_name), sid=String(b.static_id??'').trim();
                    const day=new Date(new Date().toLocaleDateString('sv-SE',{timeZone:'Europe/Moscow'})+'T00:00:00Z');day.setUTCDate(day.getUTCDate()-(day.getUTCDay()+6)%7);
                    const currentWeek=day.toISOString().slice(0,10);
                    if(!old && b.week_start && b.week_start!==currentWeek) return json({error:'Отчётная неделя изменилась. Повторите сохранение.'},409);
                    b.week_start=old?old.week_start:currentWeek;
                    if (!name || !/^\d{1,20}$/.test(sid) || !validWeek(b.week_start)) return json({error:'Проверьте имя, Static ID и неделю'},400);
                    const d=b.report_data, rates=type==='main'?[2,3,1,3,4,3]:[5,5,15,10,2,3,3,4];
                    if (!d || !Array.isArray(d.rows) || d.rows.length!==rates.length) return json({error:'Некорректные показатели'},400);
                    const integer=n=>Number.isSafeInteger(n)&&n>=0&&n<=1000000;
                    if (!d.rows.every(r=>r&&integer(r.total)&&integer(r.rejected)&&r.rejected<=r.total&&(type!=='main'||integer(r.bodi)))) return json({error:'Проверьте количества'},400);
                    const extra=type==='main'?d.extra:0;
                    if (!integer(extra)) return json({error:'Некорректные дополнительные баллы'},400);
                    const pts=d.rows.map((r,i)=>(r.total-r.rejected)*rates[i]);
                    const total=pts.reduce((a,b)=>a+b,extra), instr=type==='instructor'?pts.slice(0,4).reduce((a,b)=>a+b,0):0;
                    if(type==='main' && !/^\d{4}-\d{2}-\d{2}$/.test(d.join_date||'')) return json({error:'Укажите дату вступления'},400);
                    const norm=Number(total>=500&&(type==='instructor'?instr>=250:d.rows.reduce((a,r)=>a+r.bodi,0)<=5));
                    const end=new Date(b.week_start+'T00:00:00Z');end.setUTCDate(end.getUTCDate()+6);
                    const remarks=String(b.remarks??'').slice(0,10000), data=JSON.stringify(d);
                    if(data.length>30000)return json({error:'Слишком большой отчёт'},400);
                    const labels=type==='main'?['ПМП день','ПМП ночь','Отмена вызова','Вакцинация ELS','Вакцинация SH/PB','Медсправки']:['Проверка повышений','Проверка недельников','Крафт','Проверка больниц','Дневная реанимация','Ночная реанимация','Вакцинация','Медсправки'];
                    const reportText=[name+' · Static ID: '+sid,...labels.map((l,i)=>l+': '+(d.rows[i].total-d.rows[i].rejected)),...(type==='main'?['Дата вступления: '+d.join_date,'Доп. баллы: '+extra]:['Инструкторские баллы: '+instr,'Выслуга: '+String(d.seniority||'')]),'Общий балл: '+total,norm?'Норма выполнена':'Норма не выполнена',remarks].join('\n');
                    const values=[name,sid,b.week_start,end.toISOString().slice(0,10),total,instr,norm,data,reportText,remarks];
                    try {
                        if(old) await env.DB.prepare('UPDATE weekly_reports SET game_name=?,static_id=?,week_start=?,week_end=?,total_points=?,instructor_points=?,norm_completed=?,report_data=?,report_text=?,remarks=?,updated_at=CURRENT_TIMESTAMP,updated_by=? WHERE id=?').bind(...values,u.discord_id,old.id).run();
                        else await env.DB.prepare('INSERT INTO weekly_reports (game_name,static_id,week_start,week_end,total_points,instructor_points,norm_completed,report_data,report_text,remarks,report_type,checked_by,checked_by_name) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)').bind(...values,type,u.discord_id,u.game_name).run();
                    } catch(e) {if(String(e).includes('UNIQUE'))return json({error:'Отчёт за эту неделю уже существует'},409);throw e;}
                    return json({ok:true,total_points:total,norm_completed:norm});
                }
            }

            /* =================================
               СПИСОК СОТРУДНИКОВ
               ================================= */

            if (
                path === '/api/users' &&
                method === 'GET'
            ) {

                if (!['Curator', 'Head', 'Dep', 'INTS'].includes(u.role)) {
                    return json({
                        error: 'Forbidden'
                    }, 403);
                }

                const result = await env.DB.prepare(`
                    SELECT
                        discord_id,
                        username,
                        display_name,
                        game_name,
                        avatar,
                        role,
                        created_at,
                        last_login,
                        assigned_by,
                        assigned_at, is_blocked, blocked_at, blocked_by
                    FROM users
                    WHERE (is_blocked = 0 OR ? = 'Curator' OR (? = 'Head' AND role IN ('Head','Dep','INTS','Pending')) OR (? = 'Dep' AND role IN ('Dep','INTS','Pending')))
                    AND (? != 'INTS' OR role IN ('Curator','Head','Dep','INTS'))
                    ORDER BY created_at DESC
                `).bind(u.role,u.role,u.role,u.role).all();

                return json({
                    users: result.results
                });
            }

            if (method === 'POST' && ['/api/users/role','/api/users/block','/api/users/restore','/api/users/delete'].includes(path)) {
                const body = await req.json().catch(() => null);
                const id = body?.discord_id;
                if (typeof id !== 'string' || !/^\d+$/.test(id) || id === u.discord_id || id === env.CURATOR_ID) return json({error:'Недопустимый сотрудник'},400);
                const actor = `EXISTS (SELECT 1 FROM users a WHERE a.discord_id = ? AND a.role = ? AND a.is_blocked = 0)`;
                let result;
                if (path === '/api/users/role') {
                    const allowed = {Curator:['Head','Dep','INTS'],Head:['Head','Dep','INTS'],Dep:['Dep','INTS']}[u.role] || [];
                    if (!allowed.includes(body.role)) return json({error:'Нет полномочий'},403);
                    const targets = {Curator:['Pending','Head','Dep','INTS'],Head:['Pending','Head','Dep','INTS'],Dep:['Pending','Dep','INTS']}[u.role] || [];
                    const marks = targets.map(()=>'?').join(',');
                    result = await env.DB.prepare(`UPDATE users SET role=?, assigned_by=?, assigned_at=CURRENT_TIMESTAMP WHERE discord_id=? AND is_blocked=0 AND role IN (${marks}) AND ${actor}`).bind(body.role,u.discord_id,id,...targets,u.discord_id,u.discord_id === env.CURATOR_ID ? 'Curator' : u.role).run();
                } else if (path === '/api/users/block') {
                    const update = env.DB.prepare(`UPDATE users SET is_blocked=1, blocked_at=CURRENT_TIMESTAMP, blocked_by=? WHERE discord_id=? AND is_blocked=0 AND role!='Curator' AND (?='Curator' OR (?='Head' AND role IN ('Head','Dep','INTS','Pending')) OR (?='Dep' AND role IN ('Dep','INTS','Pending'))) AND ${actor}`).bind(u.discord_id,id,u.role,u.role,u.role,u.discord_id,u.discord_id === env.CURATOR_ID ? 'Curator' : u.role);
                    const revoke = env.DB.prepare(`DELETE FROM sessions WHERE discord_id=? AND EXISTS (SELECT 1 FROM users WHERE discord_id=? AND is_blocked=1)`).bind(id,id);
                    [result] = await env.DB.batch([update,revoke]);
                } else {
                    const permitted = {Curator:['Head','Dep','INTS','Pending'],Head:['Head','Dep','INTS','Pending'],Dep:['Dep','INTS','Pending']}[u.role] || [];
                    if (!permitted.length) return json({error:'Нет полномочий'},403);
                    const placeholders = permitted.map(()=>'?').join(',');
                    const guard = `discord_id=? AND is_blocked=1 AND role IN (${placeholders}) AND ${actor}`;
                    const args = [id,...permitted,u.discord_id,u.discord_id === env.CURATOR_ID ? 'Curator' : u.role];
                    if (path === '/api/users/delete') {
                        if (body.confirm !== true) return json({error:'Подтвердите удаление'},400);
                        const clear = env.DB.prepare(`UPDATE users SET assigned_by=NULL WHERE assigned_by=? AND EXISTS (SELECT 1 FROM users WHERE ${guard})`).bind(id,...args);
                        const remove = env.DB.prepare(`DELETE FROM users WHERE ${guard}`).bind(...args);
                        const results = await env.DB.batch([clear,remove]);
                        result = results[1];
                    } else {
                        result = await env.DB.prepare(`UPDATE users SET is_blocked=0, blocked_at=NULL, blocked_by=NULL WHERE ${guard}`).bind(...args).run();
                    }
                }
                return result.meta.changes ? json({ok:true}) : json({error:'Нет полномочий или сотрудник недоступен'},403);
            }

            return json({
                error: 'Not found'
            }, 404);

        } catch (e) {

            console.error('PM OS API:', e);

            return json({
                error: 'Server error'
            }, 500);
        }
    }
};

function taskNotice(db,actor,targets,title,taskTitle,detail=''){
 return [...new Set(targets)].filter(x=>x&&x!==actor.discord_id).map(id=>db.prepare("INSERT INTO notification_events(app,title,detail,audience,target) SELECT 'announcements',?,?,'task_private',discord_id FROM users WHERE discord_id=? AND is_blocked=0 AND role IN ('Curator','Head','Dep')").bind(title,`${actor.game_name||actor.username} · ${actor.role} — ${taskTitle}${detail?'\n'+detail.slice(0,500):''}`,id));
}
async function taskTargets(db,id){return (await db.prepare("SELECT r.discord_id FROM curator_task_recipients r JOIN users u ON u.discord_id=r.discord_id WHERE r.task_id=? AND u.is_blocked=0 AND u.role IN ('Head','Dep') AND (r.individual=1 OR EXISTS(SELECT 1 FROM curator_task_roles tr WHERE tr.task_id=r.task_id AND tr.role=u.role))").bind(id).all()).results.map(x=>x.discord_id);}
async function syncTaskRoles(db){await db.prepare("INSERT OR IGNORE INTO curator_task_recipients(task_id,discord_id,game_name,static_id,role,individual) SELECT tr.task_id,u.discord_id,u.game_name,u.static_id,u.role,0 FROM curator_task_roles tr JOIN users u ON u.role=tr.role WHERE u.is_blocked=0 AND u.game_name IS NOT NULL").run();}
