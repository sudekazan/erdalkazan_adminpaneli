const jwt = require('jsonwebtoken');

// Çıkış yapılmış oturumların kimlikleri (jti) ve oturumun bitiş zamanı (ms).
// Liste bellekte tutulur: kapsayıcı yeniden başlarsa sıfırlanır ve çıkış
// yapılmış ama süresi dolmamış oturumlar yeniden geçerli olur. Uygulama tek
// süreçte çalıştığı için bu sınır kabul edildi; birden çok süreç ya da
// kalıcılık gerekirse liste veritabanına taşınmalı.
const revoked = new Map();

function purgeExpired(now = Date.now()) {
  for (const [jti, expiresAt] of revoked) {
    if (expiresAt <= now) revoked.delete(jti);
  }
}

// Oturumu süresi dolana kadar geçersiz sayar.
function revokeSession(payload) {
  if (!payload || typeof payload.jti !== 'string' || typeof payload.exp !== 'number') return;
  purgeExpired();
  revoked.set(payload.jti, payload.exp * 1000);
}

// Returns the decoded session for a valid `token` cookie, otherwise null.
// There is deliberately no development bypass: every environment requires
// a real login, so a missing or wrong NODE_ENV can never open the panel.
function verifySession(req) {
  const token = req.cookies && req.cookies.token;
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) return null;
  let payload;
  try {
    payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
  // Kimliği (jti) olmayan oturum iptal edilemez; bu yüzden kabul edilmez.
  if (typeof payload.jti !== 'string' || revoked.has(payload.jti)) return null;
  return payload;
}

const authenticateToken = (req, res, next) => {
  const user = verifySession(req);
  if (!user) {
    return res.status(401).json({ message: 'Oturum açmanız gerekiyor' });
  }
  req.user = user;
  next();
};

const isAdmin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ message: 'Bu işlem için yönetici yetkisi gerekiyor' });
  }
};

module.exports = {
  verifySession,
  revokeSession,
  authenticateToken,
  isAdmin
};
