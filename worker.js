
/* =========================================
   PM OS — SERVER API
   Created by A & A Mercury
   ========================================= */

// Роли сотрудников

const roles = [
    'Pending',
    'INTS',
    'Dep',
    'Head',
    'Curator'
];

// Права доступа к приложениям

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

// Генерация случайного токена

const random = () => Array.from(
    crypto.getRandomValues(new Uint8Array(32)),
    x => x.toString(16).padStart(2, '0')
).join('');

// Хеширование токена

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

// Настройки cookies

const cookie = (name, value, age) =>
    `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;

const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
};

// JSON-ответ

const json = (data, status = 200) =>
    Response.json(data, { status, headers });

// Перенаправление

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

// Чтение cookies

function readCookie(req, name) {
    return (req.headers.get('Cookie') || '')
        .split(';')
        .map(x => x.trim())
        .find(x => x.startsWith(name + '='))
        ?.slice(name.length + 1) || '';
}

// Проверка доступа к приложению

function canAccess(path, role) {
    return appPermissions[path]?.includes(role) || false;
}

// Выдача файлов планшета

async function serveAsset(req, env) {
    const response = await env.ASSETS.fetch(req);

    const h = new Headers(response.headers);

    h.set('Cache-Control', 'no-store');
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('Referrer-Policy', 'no-referrer');
    h.set('X-Frame-Options', 'SAMEORIGIN');

    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers: h
    });
}

// Проверка текущего пользователя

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
            u.avatar,
            u.role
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
    }

    return u;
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

            /* =================================
               РАБОЧИЙ ПЛАНШЕТ
               ================================= */

            if (
                (path === '/' || path === '/index.html') &&
                method === 'GET'
            ) {
                return serveAsset(req, env);
            }

            /* =================================
               ПРОВЕРКА СЕРВЕРА
               ================================= */

            if (path === '/health' && method === 'GET') {

                await env.DB.prepare(
                    'SELECT COUNT(*) AS n FROM roles'
                ).first();

                return json({
                    service: 'PM OS',
                    status: 'ok',
                    database: 'connected',

                    configuration: !!(
                        env.DISCORD_CLIENT_ID &&
                        env.DISCORD_CLIENT_SECRET &&
                        env.DISCORD_REDIRECT_URI &&
                        env.CURATOR_ID
                    ),

                    assets: !!env.ASSETS
                });
            }

            /* =================================
               ВХОД ЧЕРЕЗ DISCORD
               ================================= */

            if (path === '/auth/login' && method === 'GET') {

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

            /* =================================
               ВОЗВРАЩЕНИЕ ИЗ DISCORD
               ================================= */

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
                    return json({
                        error: 'Ошибка авторизации. Попробуйте войти повторно.'
                    }, 400);
                }

                // Получение токена Discord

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

                // Получение профиля Discord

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

                // Назначение роли

                const role = p.id === env.CURATOR_ID
                    ? 'Curator'
                    : 'Pending';

                const session = random();

                const expiry =
                    Math.floor(Date.now() / 1000) + 86400;

                // Сохранение пользователя

                await env.DB.batch([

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

                    // Удаление просроченных сессий

                    env.DB.prepare(`
                        DELETE FROM sessions
                        WHERE expires_at <= ?
                    `).bind(
                        Math.floor(Date.now() / 1000)
                    ),

                    // Создание новой сессии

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
                ]);

                // Возвращение на рабочий планшет

                return redirect('/', [
                    cookie('pm_state', '', 0),
                    cookie('pm_session', session, 86400)
                ]);
            }

            /* =================================
               ПРОВЕРКА АВТОРИЗАЦИИ
               ================================= */

            const u = await current(req, env);

            if (!u) {
                return json({
                    error: 'Unauthorized'
                }, 401);
            }

            /* =================================
               ЗАЩИТА ПРИЛОЖЕНИЙ
               ================================= */

            if (
                path.startsWith('/apps/') &&
                method === 'GET'
            ) {

                if (!canAccess(path, u.role)) {

                    return new Response(
                        'Доступ к приложению запрещён',
                        {
                            status: 403,

                            headers: {
                                ...headers,
                                'Content-Type':
                                    'text/plain; charset=utf-8'
                            }
                        }
                    );
                }

                return serveAsset(req, env);
            }

            /* =================================
               ЛИЧНЫЙ ПРОФИЛЬ
               ================================= */

            if (path === '/api/me' && method === 'GET') {

                return json({
                    user: u,

                    apps: {

                        calculator: canAccess(
                            '/apps/calculator.html',
                            u.role
                        ),

                        instructorCalculator: canAccess(
                            '/apps/instructor-calculator.html',
                            u.role
                        ),

                        employees: canAccess(
                            '/apps/employees.html',
                            u.role
                        ),

                        settings: canAccess(
                            '/apps/settings.html',
                            u.role
                        )
                    }
                });
            }

            /* =================================
               ЗАЩИТА POST-ЗАПРОСОВ
               ================================= */

            if (
                method === 'POST' &&
                req.headers.get('Origin') !== url.origin
            ) {
                return json({
                    error: 'Invalid origin'
                }, 403);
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

                return redirect('/', [
                    cookie('pm_session', '', 0)
                ]);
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
               НАЗНАЧЕНИЕ РОЛЕЙ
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

                // Защита суперпользователя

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

                // Ограничения для Head

                if (
                    u.role === 'Head' &&
                    !['Pending', 'INTS', 'Dep'].includes(b.role)
                ) {
                    return json({
                        error: 'Forbidden'
                    }, 403);
                }

                // Обновление роли сотрудника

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

            /* =================================
               СТРАНИЦА НЕ НАЙДЕНА
               ================================= */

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
