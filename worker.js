
const roles = ['Pending', 'INTS', 'Dep', 'Head', 'Curator'];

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

const headers = {
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff'
};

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

// Основной сервер PM OS

export default {
    async fetch(req, env) {
        try {
            const url = new URL(req.url);
            const path = url.pathname;
            const method = req.method;

            // Главная страница API

            if (path === '/' && method === 'GET') {
                return json({
                    service: 'PM OS',
                    status: 'online',
                    login: '/auth/login'
                });
            }

            // Проверка работоспособности сервера

            if (path === '/health' && method === 'GET') {
                await env.DB.prepare(
                    'SELECT COUNT(*) AS n FROM roles'
                ).first();

                return json({
                    status: 'ok',
                    database: 'connected',
                    configuration: !!(
                        env.DISCORD_CLIENT_ID &&
                        env.DISCORD_CLIENT_SECRET &&
                        env.DISCORD_REDIRECT_URI &&
                        env.CURATOR_ID
                    )
                });
            }

            // Авторизация через Discord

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

            // Возвращение после авторизации Discord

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
                        error: 'Invalid or expired OAuth request. Start login again.'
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

                // Получение профиля пользователя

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

                // Автоматическое назначение Curator

                const role = p.id === env.CURATOR_ID
                    ? 'Curator'
                    : 'Pending';

                const session = random();

                const expiry =
                    Math.floor(Date.now() / 1000) + 86400;

                // Сохранение пользователя и сессии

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

                    env.DB.prepare(`
                        DELETE FROM sessions
                        WHERE expires_at <= ?
                    `).bind(
                        Math.floor(Date.now() / 1000)
                    ),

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

                return redirect('/api/me', [
                    cookie('pm_state', '', 0),
                    cookie('pm_session', session, 86400)
                ]);
            }

            // Проверка авторизации

            const u = await current(req, env);

            if (!u) {
                return json({
                    error: 'Unauthorized'
                }, 401);
            }

            // Личный профиль и права доступа

            if (path === '/api/me' && method === 'GET') {
                return json({
                    user: u,
                    apps: {
                        calculator: [
                            'Curator',
                            'Head',
                            'INTS'
                        ].includes(u.role),

                        instructorCalculator: [
                            'Curator',
                            'Head',
                            'Dep'
                        ].includes(u.role),

                        employees: [
                            'Curator',
                            'Head'
                        ].includes(u.role),

                        settings: u.role !== 'Pending'
                    }
                });
            }

            // Защита запросов на изменение данных

            if (
                method === 'POST' &&
                req.headers.get('Origin') !== url.origin
            ) {
                return json({
                    error: 'Invalid origin'
                }, 403);
            }

            // Выход из аккаунта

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

            // Получение списка сотрудников

            if (path === '/api/users' && method === 'GET') {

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
                        last_login
                    FROM users
                    ORDER BY created_at DESC
                `).all();

                return json({
                    users: result.results
                });
            }

            // Назначение должностей сотрудникам

            if (
                path === '/api/users/role' &&
                method === 'POST'
            ) {
                if (!['Curator', 'Head'].includes(u.role)) {
                    return json({
                        error: 'Forbidden'
                    }, 403);
                }

                const b = await req.json();

                // Защита суперпользователя

                if (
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
            return json({
                error: 'Server error'
            }, 500);
        }
    }
};
