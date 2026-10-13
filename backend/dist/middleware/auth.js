import { SESSION_COOKIE, findSessionUser } from "../services/auth.js";
// 로그인한 사용자는 res.locals.user에 담김
export function getUser(res) {
    return res.locals.user ?? null;
}
/** 세션 쿠키가 있으면 사용자를 읽어 둠. 없거나 만료면 비로그인으로 통과 */
export function loadSession({ db, now }) {
    return (req, res, next) => {
        const token = req.cookies?.[SESSION_COOKIE];
        if (!db || typeof token !== "string" || !token) {
            next();
            return;
        }
        findSessionUser(db, token, now())
            .then((user) => {
            if (user)
                res.locals.user = user;
            next();
        })
            .catch(next);
    };
}
export function requireAuth(_req, res, next) {
    if (!getUser(res)) {
        res.status(401).json({ error: "로그인이 필요해요." });
        return;
    }
    next();
}
/** 역할 확인. 로그인 안 했으면 401, 역할이 다르면 403 */
export function requireRole(...roles) {
    return (_req, res, next) => {
        const user = getUser(res);
        if (!user) {
            res.status(401).json({ error: "로그인이 필요해요." });
            return;
        }
        if (!roles.includes(user.role)) {
            res.status(403).json({ error: "이 기능을 쓸 권한이 없어요." });
            return;
        }
        next();
    };
}
/**
 * 상태를 바꾸는 요청은 JSON만 받음. 다른 사이트의 form 전송은 JSON을 보낼 수 없고,
 * fetch로 보내면 CORS 사전 요청에서 허용 목록 밖 주소가 막힘 (세션 쿠키 CSRF 방어)
 */
export function requireJson(req, res, next) {
    if (!req.is("application/json")) {
        res.status(415).json({ error: "Content-Type: application/json 으로 보내 주세요." });
        return;
    }
    next();
}
export const CLIENT_HEADER = "X-LogTrip-Client";
/**
 * JSON이 아닌 상태 변경 요청(multipart 체크인)용 CSRF 방어. 다른 사이트의 form 전송은 임의 헤더를 붙일 수 없고,
 * fetch로 붙이면 CORS 사전 요청에서 허용 목록 밖 주소가 막힘
 */
export function requireClientHeader(req, res, next) {
    if (!req.get(CLIENT_HEADER)) {
        res.status(415).json({ error: `${CLIENT_HEADER} 헤더를 붙여 보내 주세요.` });
        return;
    }
    next();
}
