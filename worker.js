
/* =========================================
   PM OS — SERVER API v1.3.0
   Created by A & A Mercury
   ========================================= */

const roles = [
    'Pending', 'INTS', 'Dep', 'Head', 'Curator'
];

const appPermissions = {
    '/apps/calculator.html': [
        'Curator', 'Head', 'INTS'
    ],
    '/apps/settings.html': [
        'Curator', 'Head', 'Dep', 'INTS'
    ],
    '/apps/instructor-calculator.html': [
        'Curator', 'Head', 'Dep'
    ],
    '/apps/employees.html': [
        'Curator', 'Head'
    ]
};

const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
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
            u.avatar,
            u.role,
            u.created_at,
            u.last_login
        FROM sessions s
        JOIN users u
            ON u.discord_id = s.discord_id
        WHERE s.token_hash = ?
        AND s.expires_at > ?
    `).bind(
        await hash(token),
        Math.floor(Date.now() / 1000)
    ).first();

    if (u) {

        if (u.discord_id === env.CURATOR_ID) {
            u.role = 'Curator';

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
                    version: '1.3.0',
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

                        VALUES (?, ?, ?)
                    `).bind(
                        await hash(session),
                        p.id,
                        expiry
                    )
                );

                await env.DB.batch(statements);

                return redirect('/', [
                    cookie('pm_state', '', 0),
                    cookie('pm_session', session, 86400)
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

            /* ЗАЩИТА API */

            if (!u) {
                return json({
                    error: 'Unauthorized'
                }, 401);
            }

            if (
                method === 'POST' &&
                req.headers.get('Origin') !== url.origin
            ) {
                return json({
                    error: 'Invalid origin'
                }, 403);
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

                    profile_completed: completed,

                    apps: {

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

                await env.DB.prepare(`
                    UPDATE users
                    SET game_name = ?
                    WHERE discord_id = ?
                `).bind(
                    gameName,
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
                    cookie('pm_session', '', 0)
                ]);
            }

            /* ОБЯЗАТЕЛЬНЫЙ ИГРОВОЙ ПРОФИЛЬ */

            if (!profileCompleted(u)) {
                return json({
                    error: 'Profile required',
                    redirect: '/profile'
                }, 403);
            }

            /* =================================
               СПИСОК СОТРУДНИКОВ
               ================================= */

            if (
                path === '/api/users' &&
                method === 'GET'
            ) {

                if (!['Curator', 'Head'].includes(u.role)) {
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
                        assigned_at
                    FROM users
                    ORDER BY created_at DESC
                `).all();

                return json({
                    users: result.results
                });
            }

            /* =================================
               НАЗНАЧЕНИЕ ДОЛЖНОСТЕЙ
               ================================= */

            if (
                path === '/api/users/role' &&
                method === 'POST'
            ) {

                if (!['Curator', 'Head'].includes(u.role)) {
                    return json({
                        error: 'Forbidden'
                    }, 403);
                }

                let b;

                try {
                    b = await req.json();

                } catch {
                    return json({
                        error: 'Invalid request'
                    }, 400);
                }

                if (
                    !b ||
                    typeof b.discord_id !== 'string' ||
                    !roles.includes(b.role) ||
                    b.role === 'Curator' ||
                    b.discord_id === env.CURATOR_ID ||
                    b.discord_id === u.discord_id
                ) {

                    return json({
                        error: 'Invalid role assignment'
                    }, 400);
                }

                if (
                    u.role === 'Head' &&
                    !['Pending', 'INTS', 'Dep'].includes(b.role)
                ) {

                    return json({
                        error: 'Forbidden'
                    }, 403);
                }

                const result = await env.DB.prepare(`
                    UPDATE users

                    SET
                        role = ?,
                        assigned_by = ?,
                        assigned_at = CURRENT_TIMESTAMP

                    WHERE discord_id = ?
                    AND role != 'Curator'

                    AND (
                        ? = 'Curator'
                        OR role IN ('Pending', 'INTS', 'Dep')
                    )

                    AND EXISTS (
                        SELECT 1
                        FROM users
                        WHERE discord_id = ?
                        AND role = ?
                    )

                `).bind(
                    b.role,
                    u.discord_id,
                    b.discord_id,
                    u.role,
                    u.discord_id,
                    u.role
                ).run();

                if (result.meta.changes) {
                    return json({
                        ok: true
                    });
                }

                return json({
                    error: 'User not found or protected'
                }, 403);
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
