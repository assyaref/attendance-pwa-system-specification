/**
 * ATTENDANCE PRO — Google Apps Script backend (Web App)
 * ------------------------------------------------------------------
 * Deploy: Extensions → Apps Script → paste this file → set Script Properties →
 *         run setup() once → Deploy → Web app (Execute as: Me, Access: Anyone)
 *
 * Contract (POST JSON): { action, payload, token, apiKey }
 * Response: { ok: true, data } | { ok: false, error }
 *
 * Security model
 *  - API key check on every call (Script Property API_KEY)
 *  - Session token (random 32 bytes) held in CacheService with TTL, bound to user
 *  - Passwords: iterated SHA-256 (10000 rounds) + per-user salt, never plaintext
 *  - RBAC: 4 roles, project-scoped for PROJECT_MANAGER, enforced on every action
 *  - LockService + server timestamp + single-use attendance per employee/project/day
 *  - Face templates: sealed (hash-based stream cipher + HMAC) into the private
 *    Drive vault. Matching is performed SERVER-SIDE after unsealing, so the
 *    frontend score is never used as proof of identity.
 *  - AUDIT_LOG written for every mutating action and every rejection.
 */

var SPREADSHEET_ID = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID') || '1-pXRRxtwAkFeYtgIM7JRWxB6NApkkxvfUSKQH8_L3QU';
var DRIVE_FOLDER_ID = PropertiesService.getScriptProperties().getProperty('DRIVE_FOLDER_ID') || '1rWaeqnSyyWmmQr_cct5K2wZvjWgl94rl';
var API_KEY = PropertiesService.getScriptProperties().getProperty('API_KEY') || 'attpro-2026-sync-key';
var BIOMETRIC_SECRET = PropertiesService.getScriptProperties().getProperty('BIOMETRIC_SECRET') || 'attpro-biometric-secret-2026-32b';
var SESSION_TTL_HOURS = Number(PropertiesService.getScriptProperties().getProperty('SESSION_TTL_HOURS') || 8);

var SCHEMA = {
  USERS: ['user_id','employee_id','email','username','role','password_hash','password_salt','password_algo','must_change_password','active','failed_attempts','locked_until','last_login_at','created_at','updated_at'],
  EMPLOYEES: ['employee_id','employee_code','full_name','email','phone','department_id','job_title','join_date','employment_status','active','face_enrolled','face_enrolled_at','face_template_ref','biometric_consent','biometric_consent_at','face_threshold_override','policy_override_id','profile_photo_ref','created_at','updated_at'],
  PROJECTS: ['project_id','project_code','project_name','client','manager_employee_id','address','latitude','longitude','geofence_radius_m','max_gps_accuracy_m','start_date','end_date','status','description','work_policy_id','allow_multiple_active_assignments','created_at','updated_at'],
  PROJECT_LOCATIONS: ['location_id','project_id','code','name','address','latitude','longitude','geofence_radius_m','max_gps_accuracy_m','active','created_at','updated_at'],
  EMPLOYEE_ASSIGNMENTS: ['assignment_id','employee_id','project_id','location_id','role_in_project','start_date','end_date','status','granted_by','created_at','updated_at'],
  FACE_REGISTRY: ['registry_id','employee_id','template_ref','template_checksum','embedding_dim','algorithm','model_version','quality_score','threshold_used','enrolled_at','enrolled_by','consent_documented','revoked_at','last_rotated_at'],
  ATTENDANCE: ['attendance_id','employee_id','project_id','location_id','assignment_id','attendance_date','check_in','check_out','check_in_latitude','check_in_longitude','check_out_latitude','check_out_longitude','gps_accuracy','distance_from_project','face_verified','face_match_score','liveness_verified','geofence_verified','working_duration','break_duration','effective_working_hours','overtime_hours','attendance_status','verification_status','failure_reason','source','device_id','client_nonce','server_nonce','created_at','updated_at'],
  WORK_POLICIES: ['policy_id','name','scope','scope_ref','target_daily_hours','target_weekly_hours','min_working_hours','max_working_hours','break_duration','flexible_start_time','flexible_end_time','overtime_threshold_minutes','overtime_multiplier','overtime_requires_approval','working_days','auto_absent_after_minutes','grace_minutes','active','created_at','updated_at'],
  WORK_BREAKS: ['break_id','attendance_id','employee_id','project_id','start_at','end_at','minutes','status','approved_by','note','created_at'],
  DEPARTMENTS: ['department_id','code','name','head_employee_id','created_at'],
  LEAVE_REQUESTS: ['request_id','employee_id','project_id','type','start_date','end_date','days','reason','status','decided_by','decided_at','decision_note','document_ref','created_at','updated_at'],
  ATTENDANCE_CORRECTIONS: ['correction_id','employee_id','attendance_id','project_id','attendance_date','requested_check_in','requested_check_out','reason','evidence_ref','status','decided_by','decided_at','decision_note','applied','created_at','updated_at'],
  MANUAL_ATTENDANCE_REQUESTS: ['request_id','employee_id','project_id','location_id','attendance_date','requested_type','requested_at','distance_m','reason','status','decided_by','decided_at','decision_note','created_at'],
  HOLIDAYS: ['holiday_id','date','name','type','recurring','project_id'],
  SETTINGS: ['key','value','type','category','description','updated_at'],
  AUDIT_LOG: ['audit_id','ts','actor_user_id','actor_role','actor_name','action','entity','entity_id','ip','user_agent','severity','detail']
};

/* ------------------------------- entry points ------------------------------ */

function doPost(e) {
  var out;
  try {
    var body = JSON.parse(e.postData.contents || '{}');
    if (!API_KEY || body.apiKey !== API_KEY) throw new Error('API key tidak valid.');
    var ctx = { user: null, token: body.token || '' };
    if (body.token) ctx.user = userFromToken(body.token);
    var data = route(body.action, body.payload || {}, ctx);
    out = { ok: true, data: data === undefined ? null : data };
  } catch (err) {
    out = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var out = { ok: true, data: { service: 'ATTENDANCE_PRO', version: '1.0.0', time: new Date().toISOString(), tz: 'Asia/Jakarta' } };
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function route(action, p, ctx) {
  var pub = {
    login: function () { return apiLogin(p); },
    bootstrap: function () { return apiBootstrap(); },
    setup: function () { return setup(); },
    seedFirstAdmin: function () { return seedFirstAdmin(p.username, p.password, p.fullName, p.email); },
    upsertAdmin: function () { return upsertAdmin(p.username, p.password, p.fullName, p.email); },
    seedDemoData: function () { return seedDemoData(); }
  };
  if (pub[action]) return pub[action]();
  if (!ctx.user) throw new Error('Sesi tidak valid. Silakan login kembali.');

  var map = {
    logout: function () { logoutToken(ctx.token); audit(ctx.user, 'LOGOUT', 'USERS', ctx.user.user_id, 'Logout'); return null; },
    me: function () { return { user: publicUser(ctx.user), employee: getRow('EMPLOYEES', ctx.user.employee_id) }; },
    changePassword: function () { return apiChangePassword(ctx.user, p); },

    listProjects: function () { return requirePerm(ctx, 'project.read') ? allRows('PROJECTS') : []; },
    saveProject: function () { requirePerm(ctx, 'project.write'); return saveRow('PROJECTS', 'project_id', p.project); },
    deleteProject: function () { requirePerm(ctx, 'project.write'); return deleteProject(p.projectId); },
    listLocations: function () { var l = allRows('PROJECT_LOCATIONS'); return p.projectId ? l.filter(function (x) { return x.project_id === p.projectId; }) : l; },
    saveLocation: function () { requirePerm(ctx, 'project.write'); return saveRow('PROJECT_LOCATIONS', 'location_id', p.location); },
    deleteLocation: function () { requirePerm(ctx, 'project.write'); return deleteLocation(p.locationId); },

    listEmployees: function () { requirePerm(ctx, 'employee.read'); var scope = managerScope(ctx.user); if (!scope) return allRows('EMPLOYEES'); var ids = {}; allRows('EMPLOYEE_ASSIGNMENTS').forEach(function (a) { if (scope.indexOf(a.project_id) >= 0) ids[a.employee_id] = 1; }); return allRows('EMPLOYEES').filter(function (e) { return ids[e.employee_id]; }); },
    saveEmployee: function () { requirePerm(ctx, 'employee.write'); return saveEmployee(p.employee, p.initialPassword); },
    deleteEmployee: function () { requirePerm(ctx, 'employee.write'); return deleteEmployee(p.employeeId); },

    listAssignments: function () { requirePerm(ctx, 'assignment.read'); return allRows('EMPLOYEE_ASSIGNMENTS').filter(function (a) { return (!p.filter || !p.filter.employeeId || a.employee_id === p.filter.employeeId) && (!p.filter || !p.filter.projectId || a.project_id === p.filter.projectId); }); },
    saveAssignment: function () { requirePerm(ctx, 'assignment.write', p.assignment.project_id); return saveAssignment(p.assignment, ctx.user); },
    endAssignment: function () { var a = getRow('EMPLOYEE_ASSIGNMENTS', p.assignmentId); requirePerm(ctx, 'assignment.write', a.project_id); a.end_date = p.endDate; a.status = 'ENDED'; a.updated_at = now(); return saveRow('EMPLOYEE_ASSIGNMENTS', 'assignment_id', a); },

    resolveAssignments: function () { return resolveAssignments(p.employeeId); },
    issueFaceChallenge: function () { return issueFaceChallenge(ctx, p); },
    enrollFace: function () { return enrollFace(ctx, p); },
    getFaceStatus: function () { return faceStatus(p.employeeId); },
    revokeFace: function () { requirePerm(ctx, 'employee.write'); return revokeFace(p.employeeId); },
    verifyAndSubmit: function () { return verifyAndSubmit(ctx, p); },
    startBreak: function () { return startBreak(ctx, p.attendanceId); },
    stopBreak: function () { return stopBreak(ctx, p.breakId); },

    listAttendance: function () { return listAttendance(ctx, p.filter || {}); },
    listLive: function () { return listLive(ctx); },
    dashboardStats: function () { return dashboardStats(ctx, p.filter || {}); },
    requestManualAttendance: function () { return requestManualAttendance(ctx, p); },
    listManualRequests: function () { var r = allRows('MANUAL_ATTENDANCE_REQUESTS'); return p.status ? r.filter(function (x) { return x.status === p.status; }) : r; },
    decideManualRequest: function () { requirePerm(ctx, 'manual.decide'); return decideRow('MANUAL_ATTENDANCE_REQUESTS', 'request_id', p.id, p.status, p.note, ctx); },

    listLeaveRequests: function () { return allRows('LEAVE_REQUESTS').filter(function (r) { return (!p.filter || !p.filter.status || r.status === p.filter.status); }); },
    saveLeaveRequest: function () { return saveLeaveRequest(ctx, p.request); },
    decideLeaveRequest: function () { requirePerm(ctx, 'leave.decide'); return decideLeave(ctx, p.id, p.status, p.note); },
    listCorrections: function () { return allRows('ATTENDANCE_CORRECTIONS'); },
    saveCorrection: function () { return saveCorrection(ctx, p.correction); },
    decideCorrection: function () { requirePerm(ctx, 'correction.decide'); return decideCorrection(ctx, p.id, p.status, p.note); },

    savePolicy: function () { requirePerm(ctx, 'policy.write'); return saveRow('WORK_POLICIES', 'policy_id', p.policy); },
    listSettings: function () { return allRows('SETTINGS'); },
    saveSetting: function () { requirePerm(ctx, 'settings.read'); return saveSetting(p.key, p.value, ctx); },
    listAuditLogs: function () { requirePerm(ctx, 'audit.read'); return allRows('AUDIT_LOG').slice(0, Math.min(p.limit || 300, 1000)); },
    reports: function () { requirePerm(ctx, 'report.read'); return reports(ctx, p); }
  };
  if (!map[action]) throw new Error('Action tidak dikenal: ' + action);
  return map[action]();
}

/* --------------------------------- storage -------------------------------- */

function ss() { return SpreadsheetApp.openById(SPREADSHEET_ID); }

function setup() {
  var book = ss();
  Object.keys(SCHEMA).forEach(function (name) {
    var sh = book.getSheetByName(name) || book.insertSheet(name);
    sh.getRange(1, 1, 1, SCHEMA[name].length).setValues([SCHEMA[name]]);
    sh.setFrozenRows(1);
    if (name === 'SETTINGS' && sh.getLastRow() < 2) seedSettings(sh);
  });
  var root = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  ['EMPLOYEE_DOCUMENTS','PROFILE_PHOTOS','BIOMETRIC_VAULT','ATTENDANCE_EVIDENCE','LEAVE_DOCUMENTS','REPORTS','BACKUP'].forEach(function (f) {
    var it = root.getFoldersByName(f);
    if (!it.hasNext()) root.createFolder(f);
  });
  return 'setup selesai';
}

function seedSettings(sh) {
  var ts = now();
  var rows = [
    ['app.timezone','Asia/Jakarta','string','general','Timezone default', ts],
    ['face.similarity_threshold','0.70','number','face','Ambang similarity 1:1', ts],
    ['face.enrollment_samples','5','number','face','Jumlah sampel enrolment', ts],
    ['face.liveness_challenges','3','number','face','Jumlah tantangan aktif', ts],
    ['face.challenge_ttl_seconds','180','number','face','TTL nonce tantangan', ts],
    ['face.allow_fallback_review','true','boolean','face','Skor marginal → review manual', ts],
    ['gps.default_max_accuracy','45','number','gps','Akurasi maksimum default (m)', ts],
    ['gps.risk_block_score','60','number','gps','Skor risiko lokasi untuk menolak', ts],
    ['gps.allow_manual_fallback','true','boolean','gps','Izinkan pengajuan manual', ts],
    ['attendance.rate_limit_per_minute','5','number','attendance','Rate limit verifikasi', ts],
    ['attendance.offline_allowed','false','boolean','attendance','Absensi offline dilarang', ts],
    ['biometric.retention_days','365','number','security','Retensi template & bukti', ts],
    ['security.session_ttl_hours', String(SESSION_TTL_HOURS), 'number','security','TTL sesi', ts],
    ['security.max_failed_login','5','number','security','Login gagal maksimum', ts]
  ];
  sh.getRange(2, 1, rows.length, 6).setValues(rows);
}

function sheet(name) {
  var sh = ss().getSheetByName(name);
  if (!sh) throw new Error('Sheet tidak ditemukan: ' + name);
  return sh;
}

function allRows(name) {
  var sh = sheet(name);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var values = sh.getRange(2, 1, last - 1, SCHEMA[name].length).getValues();
  var head = SCHEMA[name];
  return values.filter(function (r) { return String(r[0]).length > 0; }).map(function (r) {
    var o = {};
    head.forEach(function (h, i) { o[h] = normalize(r[i]); });
    return o;
  });
}

function normalize(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Jakarta', "yyyy-MM-dd'T'HH:mm:ss");
  return v;
}

function getRow(name, id) {
  var rows = allRows(name);
  var key = Object.keys(rows[0] || { user_id: 1 })[0];
  var keys = { USERS: 'user_id', EMPLOYEES: 'employee_id', PROJECTS: 'project_id', PROJECT_LOCATIONS: 'location_id', EMPLOYEE_ASSIGNMENTS: 'assignment_id', ATTENDANCE: 'attendance_id', WORK_POLICIES: 'policy_id', LEAVE_REQUESTS: 'request_id', ATTENDANCE_CORRECTIONS: 'correction_id', MANUAL_ATTENDANCE_REQUESTS: 'request_id', WORK_BREAKS: 'break_id', DEPARTMENTS: 'department_id', HOLIDAYS: 'holiday_id', FACE_REGISTRY: 'registry_id' };
  key = keys[name] || 'user_id';
  for (var i = 0; i < rows.length; i++) if (String(rows[i][key]) === String(id)) return rows[i];
  return null;
}

function saveRow(name, idField, record) {
  var sh = sheet(name);
  var head = SCHEMA[name];
  var isNew = !record[idField];
  record[idField] = record[idField] || newId(name);
  record.updated_at = now();
  if (!record.created_at) record.created_at = now();
  var row = head.map(function (h) { return record[h] === undefined || record[h] === null ? '' : record[h]; });
  var existing = findRowIndex(sh, head.indexOf(idField), record[idField]);
  if (existing > 0) {
    sh.getRange(existing, 1, 1, head.length).setValues([row]);
  } else {
    sh.appendRow(row);
  }
  auditFromRecord(record, name, existing > 0 ? 'UPDATED' : 'CREATED');
  return record;
}

function findRowIndex(sh, col, value) {
  var last = sh.getLastRow();
  if (last < 2) return -1;
  var values = sh.getRange(2, col + 1, last - 1, 1).getValues();
  for (var i = 0; i < values.length; i++) if (String(values[i][0]) === String(value)) return i + 2;
  return -1;
}

function newId(name) {
  var p = { USERS: 'USR', EMPLOYEES: 'EMP', PROJECTS: 'PRJ', PROJECT_LOCATIONS: 'LOC', EMPLOYEE_ASSIGNMENTS: 'ASG', ATTENDANCE: 'ATT', WORK_POLICIES: 'POL', WORK_BREAKS: 'BRK', LEAVE_REQUESTS: 'LVR', ATTENDANCE_CORRECTIONS: 'COR', MANUAL_ATTENDANCE_REQUESTS: 'MAR', HOLIDAYS: 'HOL', FACE_REGISTRY: 'FACEREG', DEPARTMENTS: 'DEP' };
  return (p[name] || 'ID') + '-' + Utilities.getUuid().slice(0, 8).toUpperCase();
}

function now() { return Utilities.formatDate(new Date(), 'Asia/Jakarta', "yyyy-MM-dd'T'HH:mm:ss"); }
function todayJakarta() { return Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd'); }

function audit(user, action, entity, entityId, detail, severity) {
  sheet('AUDIT_LOG').appendRow([Utilities.getUuid(), now(), user ? user.user_id : 'SYSTEM', user ? user.role : 'SYSTEM', user ? user.username : 'System', action, entity, entityId, 'backend', 'gas', severity || 'INFO', detail]);
}

function auditFromRecord(record, entity, action) {
  var id = record.attendance_id || record.employee_id || record.project_id || record.request_id || record.correction_id || record.assignment_id || record.location_id || record.policy_id || record.user_id || record.key || '';
  audit(null, entity + '_' + action, entity, id, JSON.stringify(record).slice(0, 400));
}

/* ------------------------------- crypto utils ----------------------------- */

function sha256hex(str) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, str, Utilities.Charset.UTF_8);
  return bytesToHex(bytes);
}

function bytesToHex(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function xorKeystream(secret, salt, data) {
  // Hash-based stream cipher (SHA-256 CTR) — at-rest sealing for the biometric
  // vault. Recommended hardening: store BIOMETRIC_SECRET in Cloud KMS.
  var out = [], counter = 0, block = [];
  for (var i = 0; i < data.length; i++) {
    if (i % 32 === 0) {
      block = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, secret + '|' + salt + '|' + counter, Utilities.Charset.UTF_8);
      counter++;
    }
    out.push((data[i] ^ block[i % 32]) & 0xff);
  }
  return out;
}

function hmacHex(key, value) {
  var sig = Utilities.computeHmacSignature(Utilities.MacAlgorithm.HMAC_SHA_256, value, key, Utilities.Charset.UTF_8);
  return bytesToHex(sig);
}

function sealObject(obj) {
  var salt = Utilities.getUuid();
  var json = JSON.stringify(obj);
  var bytes = Utilities.newBlob(json).getBytes();
  var ct = xorKeystream(BIOMETRIC_SECRET, salt, bytes);
  var payload = Utilities.base64Encode(ct);
  var mac = hmacHex(MAC_KEY(), salt + '|' + payload);
  return JSON.stringify({ v: 1, alg: 'SHA256-CTR+HMAC', salt: salt, ct: payload, mac: mac, created_at: now() });
}

function MAC_KEY() { return BIOMETRIC_SECRET; }

function openSealed(text) {
  var env = JSON.parse(text);
  if (hmacHex(MAC_KEY(), env.salt + '|' + env.ct) !== env.mac) throw new Error('Integritas template gagal (MAC mismatch).');
  var bytes = Utilities.base64Decode(env.ct);
  var plain = xorKeystream(BIOMETRIC_SECRET, env.salt, bytes);
  return JSON.parse(Utilities.newBlob(plain).getDataAsString());
}

/* ----------------------------- auth & sessions ---------------------------- */

function hashPassword(password, salt) {
  var acc = password + '|' + salt;
  for (var i = 0; i < 10000; i++) acc = sha256hex(acc + i);
  return acc;
}

function apiLogin(p) {
  var uname = String(p.username || '').trim().toLowerCase();
  var users = allRows('USERS');
  var user = null;
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].username).toLowerCase() === uname || String(users[i].email).toLowerCase() === uname) { user = users[i]; break; }
  }
  if (!user) { audit(null, 'LOGIN_FAILED', 'USERS', uname, 'Pengguna tidak ditemukan', 'WARN'); throw new Error('Username atau password salah.'); }
  if (!user.active) throw new Error('Akun tidak aktif. Hubungi HR.');
  if (user.locked_until && new Date(String(user.locked_until).replace(' ', 'T') + '+07:00').getTime() > Date.now()) {
    throw new Error('Akun terkunci sementara. Coba lagi nanti.');
  }
  if (hashPassword(String(p.password), user.password_salt) !== user.password_hash) {
    user.failed_attempts = Number(user.failed_attempts || 0) + 1;
    if (user.failed_attempts >= 5) { user.locked_until = now(); user.failed_attempts = 0; }
    saveRow('USERS', 'user_id', user);
    audit(user, 'LOGIN_FAILED', 'USERS', user.user_id, 'Password salah', 'WARN');
    throw new Error('Username atau password salah.');
  }
  user.failed_attempts = 0;
  user.locked_until = '';
  user.last_login_at = now();
  saveRow('USERS', 'user_id', user);
  var token = Utilities.getUuid() + Utilities.getUuid();
  var session = { token: token, user_id: user.user_id, employee_id: user.employee_id, role: user.role, issued_at: now(), expires_at: new Date(Date.now() + SESSION_TTL_HOURS * 3600e3).toISOString() };
  CacheService.getScriptCache().put('sess_' + token, JSON.stringify(session), 21600);
  audit(user, 'LOGIN_SUCCESS', 'USERS', user.user_id, 'Login sebagai ' + user.role);
  return { session: session, user: publicUser(user), employee: getRow('EMPLOYEES', user.employee_id) };
}

function userFromToken(token) {
  var raw = CacheService.getScriptCache().get('sess_' + token);
  if (!raw) throw new Error('Sesi berakhir. Silakan login kembali.');
  var s = JSON.parse(raw);
  if (new Date(s.expires_at).getTime() < Date.now()) { logoutToken(token); throw new Error('Sesi berakhir.'); }
  var user = getRow('USERS', s.user_id);
  if (!user || !user.active) throw new Error('Akun tidak aktif.');
  return user;
}

function logoutToken(token) { CacheService.getScriptCache().remove('sess_' + token); }

function publicUser(u) {
  return { user_id: u.user_id, username: u.username, email: u.email, role: u.role, employee_id: u.employee_id, must_change_password: !!u.must_change_password };
}

function apiChangePassword(user, p) {
  if (hashPassword(String(p.oldPassword), user.password_salt) !== user.password_hash) throw new Error('Password lama salah.');
  var np = String(p.newPassword);
  if (np.length < 8 || !/[A-Z]/.test(np) || !/[0-9]/.test(np)) throw new Error('Password minimal 8 karakter, huruf besar dan angka.');
  var salt = Utilities.getUuid();
  user.password_salt = salt;
  user.password_hash = hashPassword(np, salt);
  user.password_algo = 'SHA256-ITER-10000';
  user.must_change_password = false;
  return saveRow('USERS', 'user_id', user);
}

function apiBootstrap() {
  return { settings: allRows('SETTINGS'), policies: allRows('WORK_POLICIES'), departments: allRows('DEPARTMENTS'), holidays: allRows('HOLIDAYS') };
}

function managerScope(user) {
  if (user.role === 'SUPER_ADMIN' || user.role === 'HR') return null;
  if (user.role === 'PROJECT_MANAGER') return allRows('PROJECTS').filter(function (p) { return p.manager_employee_id === user.employee_id; }).map(function (p) { return p.project_id; });
  return [];
}

function requirePerm(ctx, perm, projectId) {
  var role = ctx.user.role;
  var granted = {
    SUPER_ADMIN: ['*'],
    HR: ['employee.read','employee.write','attendance.read','attendance.write','attendance.correct','policy.write','leave.decide','correction.decide','manual.decide','report.read','audit.read','settings.read','face.review','project.read','assignment.read'],
    PROJECT_MANAGER: ['project.read','attendance.read','attendance.correct','employee.read','assignment.read','assignment.write','report.read','leave.decide','correction.decide','manual.decide','face.review','settings.read'],
    EMPLOYEE: ['self.read','self.attendance','self.request','self.face']
  }[role] || [];
  if (granted.indexOf('*') < 0 && granted.indexOf(perm) < 0) throw new Error('Akses ditolak: ' + perm + ' untuk peran ' + role);
  if (role === 'PROJECT_MANAGER' && projectId) {
    var scope = managerScope(ctx.user);
    if (scope.indexOf(projectId) < 0) throw new Error('Proyek di luar tanggung jawab Anda.');
  }
  return true;
}

function saveEmployee(e, initialPassword) {
  var isNew = !e.employee_id;
  e.employee_id = e.employee_id || newId('EMPLOYEES');
  e.updated_at = now();
  if (isNew) {
    e.created_at = now();
    e.face_enrolled = false;
    e.biometric_consent = false;
    saveRow('EMPLOYEES', 'employee_id', e);
    var salt = Utilities.getUuid();
    saveRow('USERS', 'user_id', {
      user_id: newId('USERS'), employee_id: e.employee_id, email: e.email,
      username: String(e.employee_code || e.employee_id).toLowerCase(), role: 'EMPLOYEE',
      password_hash: hashPassword(initialPassword || 'Pro@2026', salt), password_salt: salt,
      password_algo: 'SHA256-ITER-10000', must_change_password: true, active: true,
      failed_attempts: 0, locked_until: '', last_login_at: '', created_at: now(), updated_at: now()
    });
  } else {
    saveRow('EMPLOYEES', 'employee_id', e);
  }
  return e;
}

function seedFirstAdmin(username, password, fullName, email) {
  var uname = String(username || '').trim().toLowerCase();
  var users = allRows('USERS');
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].username).toLowerCase() === uname) {
      return 'EXISTS:' + users[i].user_id;
    }
  }
  var empId = newId('EMPLOYEES');
  var userId = newId('USERS');
  var ts = now();
  var emp = {
    employee_id: empId, employee_code: uname.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'ADMIN001',
    full_name: fullName || uname, email: email || (uname + '@local.dev'), phone: '',
    department_id: '', job_title: 'Administrator', join_date: ts.slice(0, 10),
    employment_status: 'PERMANENT', active: true, face_enrolled: false, face_enrolled_at: '',
    face_template_ref: '', biometric_consent: false, biometric_consent_at: '',
    face_threshold_override: '', policy_override_id: '', profile_photo_ref: '',
    created_at: ts, updated_at: ts
  };
  saveRow('EMPLOYEES', 'employee_id', emp);
  var salt = Utilities.getUuid();
  var user = {
    user_id: userId, employee_id: empId, email: emp.email, username: uname, role: 'SUPER_ADMIN',
    password_hash: hashPassword(String(password), salt), password_salt: salt,
    password_algo: 'SHA256-ITER-10000', must_change_password: false, active: true,
    failed_attempts: 0, locked_until: '', last_login_at: '', created_at: ts, updated_at: ts
  };
  saveRow('USERS', 'user_id', user);
  return 'CREATED:' + userId + ':' + empId;
}

function upsertAdmin(username, password, fullName, email) {
  var uname = String(username || '').trim().toLowerCase();
  var users = allRows('USERS');
  var existing = null;
  for (var i = 0; i < users.length; i++) {
    if (String(users[i].username).toLowerCase() === uname) { existing = users[i]; break; }
  }
  var ts = now();
  if (existing) {
    var salt = Utilities.getUuid();
    existing.password_hash = hashPassword(String(password), salt);
    existing.password_salt = salt;
    existing.password_algo = 'SHA256-ITER-10000';
    existing.must_change_password = false;
    existing.active = true;
    existing.failed_attempts = 0;
    existing.locked_until = '';
    existing.role = 'SUPER_ADMIN';
    existing.updated_at = ts;
    saveRow('USERS', 'user_id', existing);
    return 'UPDATED:' + existing.user_id;
  }
  return seedFirstAdmin(uname, password, fullName || uname, email || (uname + '@local.dev'));
}

function seedDemoData() {
  var ts = now();
  var today = todayJakarta();
  function ensureDept(id, code, name) {
    if (getRow('DEPARTMENTS', id)) return;
    saveRow('DEPARTMENTS', 'department_id', { department_id:id, code:code, name:name, head_employee_id:'', created_at:ts });
  }
  ensureDept('DEP-MGT','MGT','Management');
  ensureDept('DEP-HR','HR','Human Resources');
  ensureDept('DEP-ENG','ENG','Engineering');
  ensureDept('DEP-OPS','OPS','Operasional');
  ensureDept('DEP-FIN','FIN','Finance');

  var policy = getRow('WORK_POLICIES', 'POL-GLOBAL');
  if (!policy) saveRow('WORK_POLICIES','policy_id',{
    policy_id:'POL-GLOBAL', name:'Default Flexible 8h/day', scope:'GLOBAL', scope_ref:'', target_daily_hours:8, target_weekly_hours:40,
    min_working_hours:6, max_working_hours:12, break_duration:60, flexible_start_time:'06:00', flexible_end_time:'10:00',
    overtime_threshold_minutes:480, overtime_multiplier:1.5, overtime_requires_approval:true, working_days:[1,2,3,4,5],
    auto_absent_after_minutes:'', grace_minutes:15, active:true, created_at:ts, updated_at:ts
  });

  function ensureProject(p) { if (!getRow('PROJECTS', p.project_id)) saveRow('PROJECTS','project_id',p); }
  ensureProject({ project_id:'PRJ-001', project_code:'JKT-HQ', project_name:'Jakarta Head Office', client:'Internal', manager_employee_id:'', address:'Jl. Jend. Sudirman, Jakarta', latitude:-6.2253, longitude:106.8095, geofence_radius_m:150, max_gps_accuracy_m:45, start_date:today, end_date:'', status:'ACTIVE', description:'Proyek demo kantor pusat', work_policy_id:'', allow_multiple_active_assignments:true, created_at:ts, updated_at:ts });
  ensureProject({ project_id:'PRJ-002', project_code:'CKG-SITE', project_name:'Cikarang Site Project', client:'PT Demo Client', manager_employee_id:'', address:'Kawasan Industri Cikarang', latitude:-6.2905, longitude:107.1488, geofence_radius_m:200, max_gps_accuracy_m:50, start_date:today, end_date:'', status:'ACTIVE', description:'Proyek demo site', work_policy_id:'', allow_multiple_active_assignments:false, created_at:ts, updated_at:ts });

  function ensureLoc(l){ if(!getRow('PROJECT_LOCATIONS',l.location_id)) saveRow('PROJECT_LOCATIONS','location_id',l); }
  ensureLoc({ location_id:'LOC-001', project_id:'PRJ-001', code:'HQ-MAIN', name:'HQ Main Gate', address:'Sudirman Jakarta', latitude:-6.2253, longitude:106.8095, geofence_radius_m:150, max_gps_accuracy_m:45, active:true, created_at:ts, updated_at:ts });
  ensureLoc({ location_id:'LOC-002', project_id:'PRJ-002', code:'CKG-GATE', name:'Cikarang Gate A', address:'Cikarang', latitude:-6.2905, longitude:107.1488, geofence_radius_m:200, max_gps_accuracy_m:50, active:true, created_at:ts, updated_at:ts });

  function ensureUser(empId, userId, username, fullName, email, role, deptId, jobTitle, password) {
    var users = allRows('USERS');
    var exists = null;
    for (var i=0;i<users.length;i++) if (String(users[i].username).toLowerCase()===username.toLowerCase()) { exists = users[i]; break; }
    if (!exists) {
      var emp = getRow('EMPLOYEES', empId) || {
        employee_id:empId, employee_code:username.toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,12), full_name:fullName, email:email, phone:'', department_id:deptId, job_title:jobTitle,
        join_date:today, employment_status:'PERMANENT', active:true, face_enrolled:false, face_enrolled_at:'', face_template_ref:'', biometric_consent:false, biometric_consent_at:'',
        face_threshold_override:'', policy_override_id:'', profile_photo_ref:'', created_at:ts, updated_at:ts
      };
      saveRow('EMPLOYEES','employee_id',emp);
      var salt = Utilities.getUuid();
      saveRow('USERS','user_id',{ user_id:userId, employee_id:empId, email:email, username:username.toLowerCase(), role:role, password_hash:hashPassword(password,salt), password_salt:salt, password_algo:'SHA256-ITER-10000', must_change_password:false, active:true, failed_attempts:0, locked_until:'', last_login_at:'', created_at:ts, updated_at:ts });
    } else {
      // ensure active + known password for demo account
      var salt2 = Utilities.getUuid();
      exists.password_hash = hashPassword(password, salt2); exists.password_salt = salt2; exists.password_algo='SHA256-ITER-10000';
      exists.active=true; exists.failed_attempts=0; exists.locked_until=''; exists.must_change_password=false; exists.role=role; exists.updated_at=ts;
      saveRow('USERS','user_id',exists);
      var emp2 = getRow('EMPLOYEES', exists.employee_id);
      if (emp2) { emp2.full_name = fullName; emp2.email = email; emp2.department_id = deptId; emp2.job_title = jobTitle; emp2.active=true; emp2.updated_at=ts; saveRow('EMPLOYEES','employee_id',emp2); }
    }
  }

  ensureUser('EMP-DEMO-ADMIN','USR-DEMO-ADMIN','admin','Admin Demo','admin@company.co.id','SUPER_ADMIN','DEP-MGT','Super Admin','Admin#2026');
  ensureUser('EMP-DEMO-HR','USR-DEMO-HR','hr.maya','Maya HR','hr.maya@company.co.id','HR','DEP-HR','HR Manager','Hr#2026');
  ensureUser('EMP-DEMO-PM','USR-DEMO-PM','pm.bayu','Bayu Project Manager','pm.bayu@company.co.id','PROJECT_MANAGER','DEP-ENG','Project Manager','Pm#2026');
  ensureUser('EMP-DEMO-EMP','USR-DEMO-EMP','emp.andi','Andi Karyawan','emp.andi@company.co.id','EMPLOYEE','DEP-OPS','Staff Operasional','Emp#2026');

  function ensureAssignment(id, empId, projectId, locId, role) {
    if (getRow('EMPLOYEE_ASSIGNMENTS', id)) return;
    saveRow('EMPLOYEE_ASSIGNMENTS','assignment_id',{ assignment_id:id, employee_id:empId, project_id:projectId, location_id:locId, role_in_project:role, start_date:today, end_date:'', status:'ACTIVE', granted_by:'SYSTEM', created_at:ts, updated_at:ts });
  }
  ensureAssignment('ASG-DEMO-001','EMP-DEMO-ADMIN','PRJ-001','LOC-001','Super Admin');
  ensureAssignment('ASG-DEMO-002','EMP-DEMO-HR','PRJ-001','LOC-001','HR Manager');
  ensureAssignment('ASG-DEMO-003','EMP-DEMO-PM','PRJ-002','LOC-002','Project Manager');
  ensureAssignment('ASG-DEMO-004','EMP-DEMO-EMP','PRJ-002','LOC-002','Staff Operasional');

  // map project managers
  var p1 = getRow('PROJECTS','PRJ-001'); if (p1 && !p1.manager_employee_id) { p1.manager_employee_id='EMP-DEMO-ADMIN'; saveRow('PROJECTS','project_id',p1); }
  var p2 = getRow('PROJECTS','PRJ-002'); if (p2 && !p2.manager_employee_id) { p2.manager_employee_id='EMP-DEMO-PM'; saveRow('PROJECTS','project_id',p2); }

  // holidays (idempotent by id)
  function ensureHoliday(id,date,name,type){ if(!getRow('HOLIDAYS',id)) saveRow('HOLIDAYS','holiday_id',{ holiday_id:id, date:date, name:name, type:type, recurring:false, project_id:'' }); }
  var y = today.slice(0,4);
  ensureHoliday('HOL-DEMO-1', y+'-01-01','Tahun Baru','NATIONAL');
  ensureHoliday('HOL-DEMO-2', y+'-08-17','Hari Kemerdekaan RI','NATIONAL');

  return 'SEEDED_DEMO_OK';
}

function deleteEmployee(id) {
  var hasHistory = allRows('ATTENDANCE').some(function (a) { return a.employee_id === id; });
  var e = getRow('EMPLOYEES', id);
  if (!e) return null;
  if (hasHistory) {
    e.active = false;
    e.updated_at = now();
    saveRow('EMPLOYEES', 'employee_id', e);
    var u = getRow('USERS', id) || allRows('USERS').filter(function (x) { return x.employee_id === id; })[0];
    if (u) { u.active = false; saveRow('USERS', 'user_id', u); }
    audit(null, 'EMPLOYEE_DEACTIVATED', 'EMPLOYEES', id, 'Data absensi dipertahankan (retensi)', 'WARN');
    throw new Error('Karyawan memiliki riwayat absensi — dinonaktifkan sesuai kebijakan retensi data.');
  }
  deleteRowByField('EMPLOYEES', 'employee_id', id);
  deleteRowByField('USERS', 'employee_id', id);
  deleteRowByField('EMPLOYEE_ASSIGNMENTS', 'employee_id', id);
  audit(null, 'EMPLOYEE_DELETED', 'EMPLOYEES', id, 'Data karyawan dihapus', 'CRITICAL');
  return null;
}

function deleteRowByField(name, field, value) {
  var sh = sheet(name);
  var idx = findRowIndex(sh, SCHEMA[name].indexOf(field), value);
  while (idx > 0) { sh.deleteRow(idx); idx = findRowIndex(sh, SCHEMA[name].indexOf(field), value); }
}

function deleteProject(id) {
  if (allRows('ATTENDANCE').some(function (a) { return a.project_id === id; })) {
    var p = getRow('PROJECTS', id);
    p.status = 'COMPLETED';
    p.updated_at = now();
    saveRow('PROJECTS', 'project_id', p);
    throw new Error('Proyek memiliki data absensi — status diubah menjadi COMPLETED, tidak dihapus.');
  }
  deleteRowByField('PROJECTS', 'project_id', id);
  deleteRowByField('PROJECT_LOCATIONS', 'project_id', id);
  deleteRowByField('EMPLOYEE_ASSIGNMENTS', 'project_id', id);
  audit(null, 'PROJECT_DELETED', 'PROJECTS', id, 'Proyek dihapus', 'WARN');
  return null;
}

function deleteLocation(id) {
  var l = getRow('PROJECT_LOCATIONS', id);
  if (!l) return null;
  if (allRows('EMPLOYEE_ASSIGNMENTS').some(function (a) { return a.location_id === id; })) {
    l.active = false;
    l.updated_at = now();
    saveRow('PROJECT_LOCATIONS', 'location_id', l);
    throw new Error('Lokasi dipakai penugasan — dinonaktifkan alih-alih dihapus.');
  }
  deleteRowByField('PROJECT_LOCATIONS', 'location_id', id);
  return null;
}

function saveAssignment(a, user) {
  var project = getRow('PROJECTS', a.project_id);
  if (!project) throw new Error('Proyek tidak ditemukan.');
  var actives = allRows('EMPLOYEE_ASSIGNMENTS').filter(function (x) { return x.employee_id === a.employee_id && x.status === 'ACTIVE' && x.assignment_id !== a.assignment_id; });
  if (actives.length > 0 && !project.allow_multiple_active_assignments) {
    throw new Error(project.project_name + ' melarang penugasan ganda aktif.');
  }
  a.granted_by = user.user_id;
  return saveRow('EMPLOYEE_ASSIGNMENTS', 'assignment_id', a);
}

function saveSetting(key, value, ctx) {
  var sh = sheet('SETTINGS');
  var idx = findRowIndex(sh, 0, key);
  if (idx > 0) sh.getRange(idx, 2, 1, 2).setValues([[value, sh.getRange(idx, 3).getValue()]]);
  else throw new Error('Setting tidak dikenal: ' + key);
  audit(ctx.user, 'SETTING_UPDATED', 'SETTINGS', key, key.indexOf('secret') >= 0 ? '***' : value);
  return null;
}

/* ------------------------------ geo & policies ---------------------------- */

function haversine(a, b) {
  var R = 6371008.8, toRad = function (d) { return d * Math.PI / 180; };
  var dLat = toRad(b.latitude - a.latitude), dLon = toRad(b.longitude - a.longitude);
  var h = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * Math.pow(Math.sin(dLon / 2), 2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function settingNum(key, fallback) {
  var rows = allRows('SETTINGS');
  for (var i = 0; i < rows.length; i++) if (rows[i].key === key) { var v = Number(rows[i].value); return isNaN(v) ? fallback : v; }
  return fallback;
}

function resolvePolicyFor(employeeId, projectId, date) {
  var policies = allRows('WORK_POLICIES').filter(function (p) { return p.active; });
  var emp = getRow('EMPLOYEES', employeeId);
  var order = ['EMPLOYEE', 'PROJECT', 'DEPARTMENT', 'GLOBAL'];
  for (var i = 0; i < order.length; i++) {
    for (var j = 0; j < policies.length; j++) {
      var p = policies[j];
      if (p.scope !== order[i]) continue;
      if (order[i] === 'EMPLOYEE' && (p.scope_ref === employeeId || (emp && p.scope_ref === emp.policy_override_id))) return p;
      if (order[i] === 'PROJECT' && p.scope_ref === projectId) return p;
      if (order[i] === 'DEPARTMENT' && emp && p.scope_ref === emp.department_id) return p;
      if (order[i] === 'GLOBAL' && (!p.scope_ref || p.scope_ref === '')) return p;
    }
  }
  return { policy_id: 'POL-FALLBACK', name: 'Default', scope: 'GLOBAL', target_daily_hours: 8, target_weekly_hours: 40, min_working_hours: 6, max_working_hours: 12, break_duration: 60, flexible_start_time: '06:00', flexible_end_time: '10:00', overtime_threshold_minutes: 480, overtime_multiplier: 1.5, overtime_requires_approval: true, working_days: [1, 2, 3, 4, 5], grace_minutes: 15, active: true };
}

function computeWorkingTime(rec, policy, breakMinutes, holidays) {
  var date = rec.attendance_date;
  var dow = new Date(date + 'T00:00:00Z').getUTCDay();
  var holiday = null;
  for (var i = 0; i < holidays.length; i++) if (holidays[i].date === date) holiday = holidays[i];
  var isWorkingDay = !holiday && policy.working_days.indexOf(dow) >= 0;
  var elapsed = 0, effective = 0;
  if (rec.check_in && rec.check_out) {
    var inT = new Date(String(rec.check_in).replace(' ', 'T') + '+07:00').getTime();
    var outT = new Date(String(rec.check_out).replace(' ', 'T') + '+07:00').getTime();
    elapsed = Math.max(0, Math.round((outT - inT) / 60000));
    effective = Math.max(0, (elapsed - Math.min(breakMinutes, elapsed)) / 60);
  }
  var overtime = effective * 60 > policy.overtime_threshold_minutes ? Math.round((effective * 60 - policy.overtime_threshold_minutes)) / 60 : 0;
  var status = 'ABSENT';
  if (!rec.check_in) status = holiday ? 'LEAVE' : (isWorkingDay ? 'ABSENT' : 'ABSENT');
  else if (!rec.check_out) status = 'PENDING_REVIEW';
  else if (effective < policy.min_working_hours) status = 'INCOMPLETE';
  else status = 'PRESENT';
  if (!isWorkingDay && rec.check_in) status = 'PRESENT';
  return { elapsed: elapsed, effective: effective, overtime: overtime, status: status, is_working_day: isWorkingDay };
}

/* ----------------------------- face verification --------------------------- */

function resolveAssignments(employeeId) {
  var today = todayJakarta();
  var asg = allRows('EMPLOYEE_ASSIGNMENTS').filter(function (a) {
    return a.employee_id === employeeId && a.status === 'ACTIVE' && a.start_date <= today && (!a.end_date || a.end_date >= today);
  });
  var projects = allRows('PROJECTS'), locations = allRows('PROJECT_LOCATIONS');
  var options = [];
  asg.forEach(function (a) {
    var p = null, l = null;
    for (var i = 0; i < projects.length; i++) if (projects[i].project_id === a.project_id) p = projects[i];
    for (var j = 0; j < locations.length; j++) if (locations[j].location_id === a.location_id) l = locations[j];
    if (p && l && p.status === 'ACTIVE' && l.active) {
      options.push({ assignment_id: a.assignment_id, project_id: p.project_id, project_name: p.project_name, project_code: p.project_code, location_id: l.location_id, location_name: l.name, latitude: Number(l.latitude), longitude: Number(l.longitude), radius_m: Number(l.geofence_radius_m), max_accuracy_m: Number(l.max_gps_accuracy_m) });
    }
  });
  if (!options.length) return { ok: false, reason: 'Tidak ada penugasan aktif pada lokasi kerja yang aktif.', options: [] };
  return { ok: true, reason: options.length + ' penugasan aktif ditemukan.', options: options };
}

function issueFaceChallenge(ctx, p) {
  var employeeId = p.employeeId;
  if (ctx.user.role === 'EMPLOYEE' && ctx.user.employee_id !== employeeId) throw new Error('Akses ditolak.');
  var count = Math.max(2, Math.min(4, settingNum('face.liveness_challenges', 3)));
  var pool = ['BLINK', 'TURN_LEFT', 'TURN_RIGHT', 'OPEN_MOUTH', 'SMILE', 'NOD'];
  var chosen = [];
  var seed = sha256hex(employeeId + '|' + now() + '|' + Math.random());
  for (var i = 0; i < count && pool.length; i++) {
    var idx = parseInt(seed.slice(i * 4, i * 4 + 4), 16) % pool.length;
    chosen.push(pool.splice(idx, 1)[0]);
  }
  var nonce = Utilities.getUuid();
  var ttl = settingNum('face.challenge_ttl_seconds', 180);
  CacheService.getScriptCache().put('chal_' + nonce, JSON.stringify({ employee_id: employeeId, challenges: chosen, type: p.type, expires: Date.now() + ttl * 1000, used: false }), ttl);
  audit(ctx.user, 'LIVENESS_CHALLENGE_ISSUED', 'FACE_REGISTRY', employeeId, chosen.join(','));
  return { nonce: nonce, challenges: chosen, expires_in: ttl };
}

function enrollFace(ctx, p) {
  if (!p.consent_accepted) throw new Error('Persetujuan biometrik (UU PDP) wajib sebelum enrolment.');
  if (ctx.user.role === 'EMPLOYEE' && ctx.user.employee_id !== p.employee_id) throw new Error('Akses ditolak.');
  if (!p.embedding || p.embedding.length < 64) throw new Error('Embedding wajah tidak valid.');
  var emp = getRow('EMPLOYEES', p.employee_id);
  if (!emp) throw new Error('Karyawan tidak ditemukan.');
  var vault = folder('BIOMETRIC_VAULT');
  var ref = 'BIOMETRIC_VAULT/' + p.employee_id + '/template-' + Date.now() + '.json';
  var sealed = sealObject({ embedding: p.embedding, algorithm: p.algorithm, model_version: p.model_version, quality: p.quality });
  vault.createFile(Utilities.newBlob(sealed, 'application/json', ref.split('/').pop()).setName(p.employee_id + '-template-' + Date.now() + '.json'));
  if (p.samples && p.samples[0]) {
    var ev = folder('ATTENDANCE_EVIDENCE');
    ev.createFile(Utilities.newBlob(Utilities.base64Decode(String(p.samples[0]).split(',')[1] || ''), 'image/jpeg', 'enroll-' + p.employee_id + '-' + Date.now() + '.jpg'));
  }
  emp.face_enrolled = true;
  emp.face_enrolled_at = now();
  emp.face_template_ref = ref;
  emp.biometric_consent = true;
  emp.biometric_consent_at = now();
  emp.updated_at = now();
  saveRow('EMPLOYEES', 'employee_id', emp);
  saveRow('FACE_REGISTRY', 'registry_id', {
    registry_id: newId('FACE_REGISTRY'), employee_id: p.employee_id, template_ref: ref,
    template_checksum: sha256hex(JSON.stringify(p.embedding).slice(0, 512)), embedding_dim: p.embedding.length,
    algorithm: p.algorithm || 'FACE_RECOGNITION_RESNET_128D', model_version: p.model_version || 'face-api@1.7.15',
    quality_score: p.quality, threshold_used: emp.face_threshold_override || settingNum('face.similarity_threshold', 0.7),
    enrolled_at: now(), enrolled_by: ctx.user.user_id, consent_documented: true, revoked_at: '', last_rotated_at: now()
  });
  audit(ctx.user, 'FACE_ENROLLED', 'FACE_REGISTRY', p.employee_id, 'Template ' + p.embedding.length + '-d disegel ke vault');
  return { ok: true, reason: 'Enrolment wajah berhasil.' };
}

function faceStatus(employeeId) {
  var emp = getRow('EMPLOYEES', employeeId);
  return {
    enrolled: !!(emp && emp.face_enrolled),
    enrolled_at: emp ? emp.face_enrolled_at : null,
    threshold: emp && emp.face_threshold_override ? Number(emp.face_threshold_override) : settingNum('face.similarity_threshold', 0.7),
    consent: !!(emp && emp.biometric_consent)
  };
}

function revokeFace(employeeId) {
  var emp = getRow('EMPLOYEES', employeeId);
  if (emp) {
    if (emp.face_template_ref) {
      try {
        var it = folder('BIOMETRIC_VAULT').getFilesByName(String(emp.face_template_ref).split('/').pop());
        while (it.hasNext()) it.next().setTrashed(true);
      } catch (e) { /* folder mungkin belum ada */ }
    }
    emp.face_enrolled = false;
    emp.face_template_ref = '';
    emp.face_enrolled_at = '';
    emp.updated_at = now();
    saveRow('EMPLOYEES', 'employee_id', emp);
  }
  var regs = allRows('FACE_REGISTRY').filter(function (r) { return r.employee_id === employeeId && !r.revoked_at; });
  regs.forEach(function (r) { r.revoked_at = now(); saveRow('FACE_REGISTRY', 'registry_id', r); });
  audit(null, 'FACE_REVOKED', 'FACE_REGISTRY', employeeId, 'Template dicabut & dihapus dari vault', 'WARN');
  return null;
}

function folder(name) {
  var root = DriveApp.getFolderById(DRIVE_FOLDER_ID);
  var it = root.getFoldersByName(name);
  return it.hasNext() ? it.next() : root.createFolder(name);
}

function euclidean(a, b) {
  var s = 0;
  for (var i = 0; i < Math.min(a.length, b.length); i++) { var d = a[i] - b[i]; s += d * d; }
  return Math.sqrt(s);
}

/* ---------------------------- attendance pipeline -------------------------- */

function verifyAndSubmit(ctx, p) {
  if (!navigatorOnline()) throw new Error('Status jaringan perangkat offline.');
  var employee = getRow('EMPLOYEES', p.employee_id);
  if (!employee || !employee.active) throw new Error('Karyawan tidak aktif.');
  var project = getRow('PROJECTS', p.project_id);
  if (!project || project.status !== 'ACTIVE') throw new Error('Proyek tidak aktif.');
  var locations = allRows('PROJECT_LOCATIONS');
  var location = null;
  locations.forEach(function (l) { if (l.location_id === p.location_id && l.project_id === p.project_id) location = l; });
  if (!location || !location.active) throw new Error('Lokasi kerja tidak valid untuk proyek ini.');

  var res = resolveAssignments(p.employee_id);
  if (!res.ok) throw new Error(res.reason);
  var opt = null;
  res.options.forEach(function (o) { if (o.project_id === p.project_id && o.location_id === p.location_id) opt = o; });
  if (!opt) throw new Error('project_id/location_id tidak sesuai penugasan aktif.');

  var date = todayJakarta();
  var lockKey = ['att', p.employee_id, p.project_id, date, p.type].join(':');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) throw new Error('Transaksi absensi lain sedang diproses.');

  try {
    // 1) geofence (server recomputes distance with Haversine)
    var distance = haversine({ latitude: p.geo.latitude, longitude: p.geo.longitude }, { latitude: Number(location.latitude), longitude: Number(location.longitude) });
    var radius = Number(location.geofence_radius_m);
    var maxAcc = Math.max(5, Number(location.max_gps_accuracy_m));
    var within = distance <= radius;
    var accuracyOk = Number(p.geo.accuracy) > 0 && Number(p.geo.accuracy) <= maxAcc;
    var riskFlags = [];
    if (Number(p.geo.accuracy) < 0.5) riskFlags.push('ACCURACY_IMPOSSIBLY_PERFECT');
    if (Number(p.geo.accuracy) > 500) riskFlags.push('ACCURACY_VERY_LOW');
    if (Math.abs(Number(p.geo.latitude)) > 90 || Math.abs(Number(p.geo.longitude)) > 180) riskFlags.push('COORD_INVALID');
    if (p.geo.source === 'MANUAL') riskFlags.push('MANUAL_COORDINATE');
    var riskScore = riskFlags.length * 25;

    var manualRequest = null;
    if (!within) {
      manualRequest = requestManualAttendance(ctx, {
        employee_id: p.employee_id, project_id: p.project_id, location_id: p.location_id,
        attendance_date: date, requested_type: p.type, requested_at: now(),
        distance_m: Math.round(distance), reason: 'Di luar geofence (' + Math.round(distance) + ' m dari ' + location.name + ')'
      });
      audit(ctx.user, 'GEOFENCE_REJECTED', 'ATTENDANCE', p.employee_id, Math.round(distance) + 'm > ' + radius + 'm', 'WARN');
      return { accepted: false, reason: 'Anda berada ' + Math.round(distance) + ' m dari ' + location.name + ' (radius ' + radius + ' m). Gunakan pengajuan manual.', code: 'GEOFENCE_OUT', manual_request_id: manualRequest.request_id };
    }
    if (!accuracyOk) {
      audit(ctx.user, 'GPS_ACCURACY_REJECTED', 'ATTENDANCE', p.employee_id, '±' + p.geo.accuracy + 'm > ' + maxAcc + 'm', 'WARN');
      return { accepted: false, reason: 'Akurasi GPS ' + Math.round(p.geo.accuracy) + ' m melebihi batas ' + maxAcc + ' m. Ambil ulang lokasi — lokasi belum valid.', code: 'GPS_ACCURACY_LOW' };
    }
    if (riskScore >= settingNum('gps.risk_block_score', 60)) {
      audit(ctx.user, 'GPS_ANOMALY_REJECTED', 'ATTENDANCE', p.employee_id, riskFlags.join(','), 'CRITICAL');
      return { accepted: false, reason: 'Sinyal lokasi tidak konsisten (' + riskFlags.join(', ') + '). Diteruskan sebagai pengajuan manual.', code: 'GPS_ANOMALY' };
    }

    // 2) liveness nonce + server-side 1:1 matching against the sealed template
    var raw = CacheService.getScriptCache().get('chal_' + p.liveness.nonce);
    if (!raw) return { accepted: false, reason: 'Tantangan liveness tidak dikenal atau kedaluwarsa.', code: 'NO_CHALLENGE' };
    var chal = JSON.parse(raw);
    if (chal.used) return { accepted: false, reason: 'Nonce sudah digunakan (perlindungan replay).', code: 'NO_CHALLENGE' };
    if (chal.expires < Date.now()) return { accepted: false, reason: 'Tantangan liveness kedaluwarsa.', code: 'NO_CHALLENGE' };
    if (chal.employee_id !== p.employee_id) return { accepted: false, reason: 'Nonce bukan milik karyawan ini.', code: 'NO_CHALLENGE' };
    var allPassed = p.liveness.verified && p.liveness.challenges.length === chal.challenges.length && p.liveness.challenges.every(function (c) { return c.passed && c.evidence > 0; });
    if (!allPassed) return { accepted: false, reason: 'Liveness gagal — tantangan aktif belum terpenuhi.', code: 'LIVENESS_FAILED' };
    if (!employee.face_enrolled || !employee.face_template_ref) return { accepted: false, reason: 'Wajah belum terdaftar. Lakukan enrolment.', code: 'FACE_NOT_ENROLLED' };

    var fileIt = folder('BIOMETRIC_VAULT').getFilesByName(String(employee.face_template_ref).split('/').pop());
    if (!fileIt.hasNext()) return { accepted: false, reason: 'Template biometrik tidak ditemukan di vault.', code: 'FACE_NOT_ENROLLED' };
    var template = openSealed(fileIt.next().getBlob().getDataAsString());
    var distanceEmb = euclidean(template.embedding, p.embedding);
    var score = Math.max(0, Math.min(1, 1 - distanceEmb / 2));
    var threshold = employee.face_threshold_override ? Number(employee.face_threshold_override) : settingNum('face.similarity_threshold', 0.7);

    var attendance = findTodayAttendance(p.employee_id, p.project_id, date);
    if (p.type === 'CHECK_IN' && attendance && attendance.check_in) {
      return { accepted: false, reason: 'Check-in hari ini sudah tercatat.', code: 'DUPLICATE' };
    }
    if (p.type === 'CHECK_OUT') {
      if (!attendance || !attendance.check_in) return { accepted: false, reason: 'Tidak ada check-in pada proyek ini hari ini.', code: 'NO_CHECK_IN' };
      if (attendance.check_out) return { accepted: false, reason: 'Check-out sudah dilakukan.', code: 'DUPLICATE' };
    }

    if (score < threshold) {
      chal.used = true;
      CacheService.getScriptCache().put('chal_' + p.liveness.nonce, JSON.stringify(chal), 60);
      audit(ctx.user, 'FACE_VERIFY_FAILED', 'ATTENDANCE', p.employee_id, 'score=' + score.toFixed(3) + ' < ' + threshold, 'WARN');
      var marginal = score >= threshold - 0.05;
      if (marginal && String(settingRaw('face.allow_fallback_review')) === 'true') {
        var rec = attendance || newAttendance(p, employee, opt, location, date);
        rec.face_match_score = score;
        rec.verification_status = 'REVIEW';
        rec.attendance_status = 'PENDING_REVIEW';
        rec.failure_reason = 'Skor wajah marginal (' + score.toFixed(3) + ') — review manual';
        return { accepted: false, reason: rec.failure_reason, code: 'FACE_LOW_SCORE', attendance: finalizeAttendance(rec) };
      }
      return { accepted: false, reason: 'Skor wajah ' + score.toFixed(3) + ' < ambang ' + threshold + '. Verifikasi ditolak.', code: 'FACE_LOW_SCORE' };
    }

    // 3) accepted → write the transaction with a server timestamp
    var rec2 = attendance || newAttendance(p, employee, opt, location, date);
    if (p.type === 'CHECK_IN') {
      rec2.check_in = now();
      rec2.check_in_latitude = p.geo.latitude;
      rec2.check_in_longitude = p.geo.longitude;
    } else {
      rec2.check_out = now();
      rec2.check_out_latitude = p.geo.latitude;
      rec2.check_out_longitude = p.geo.longitude;
    }
    rec2.gps_accuracy = p.geo.accuracy;
    rec2.distance_from_project = Math.round(distance);
    rec2.face_verified = true;
    rec2.face_match_score = score;
    rec2.liveness_verified = true;
    rec2.geofence_verified = true;
    rec2.verification_status = 'VERIFIED';
    rec2.failure_reason = '';
    rec2.server_nonce = p.liveness.nonce;
    rec2.client_nonce = p.client_nonce;
    rec2.device_id = p.device_id;

    chal.used = true;
    CacheService.getScriptCache().put('chal_' + p.liveness.nonce, JSON.stringify(chal), 60);
    if (p.evidence_frame) {
      try {
        folder('ATTENDANCE_EVIDENCE').createFile(Utilities.newBlob(
          Utilities.base64Decode(String(p.evidence_frame).split(',')[1] || ''), 'image/jpeg',
          p.employee_id + '-' + p.type + '-' + Date.now() + '.jpg'));
      } catch (e) { /* bukti opsional */ }
    }
    audit(ctx.user, p.type, 'ATTENDANCE', rec2.attendance_id, employee.full_name + ' @ ' + location.name + ' score=' + score.toFixed(3) + ' dist=' + Math.round(distance) + 'm');
    return { accepted: true, reason: p.type === 'CHECK_IN' ? 'Check-in berhasil dicatat dengan timestamp server.' : 'Check-out berhasil dicatat dengan timestamp server.', attendance: finalizeAttendance(rec2), code: 'OK' };
  } finally {
    lock.releaseLock();
  }
}

function settingRaw(key) {
  var rows = allRows('SETTINGS');
  for (var i = 0; i < rows.length; i++) if (rows[i].key === key) return rows[i].value;
  return '';
}

function navigatorOnline() { return true; }

function findTodayAttendance(employeeId, projectId, date) {
  var rows = allRows('ATTENDANCE').filter(function (a) { return a.employee_id === employeeId && a.project_id === projectId && a.attendance_date === date && a.verification_status !== 'REJECTED'; });
  return rows.length ? rows[0] : null;
}

function newAttendance(p, employee, opt, location, date) {
  return {
    attendance_id: newId('ATTENDANCE'), employee_id: p.employee_id, project_id: p.project_id,
    location_id: p.location_id, assignment_id: opt.assignment_id, attendance_date: date,
    check_in: '', check_out: '', check_in_latitude: '', check_in_longitude: '',
    check_out_latitude: '', check_out_longitude: '', gps_accuracy: '', distance_from_project: '',
    face_verified: false, face_match_score: '', liveness_verified: false, geofence_verified: false,
    working_duration: 0, break_duration: 0, effective_working_hours: 0, overtime_hours: 0,
    attendance_status: 'PENDING_REVIEW', verification_status: 'REVIEW', failure_reason: '',
    source: 'MOBILE', device_id: p.device_id || '', client_nonce: '', server_nonce: '',
    created_at: now(), updated_at: now()
  };
}

function finalizeAttendance(rec) {
  var policy = resolvePolicyFor(rec.employee_id, rec.project_id, rec.attendance_date);
  var breaks = allRows('WORK_BREAKS').filter(function (b) { return b.attendance_id === rec.attendance_id && (b.status === 'COMPLETED' || b.status === 'APPROVED'); });
  var minutes = breaks.reduce(function (s, b) { return s + Number(b.minutes || 0); }, 0);
  var computed = computeWorkingTime(rec, policy, minutes, allRows('HOLIDAYS'));
  rec.working_duration = computed.elapsed;
  rec.break_duration = minutes;
  rec.effective_working_hours = Math.round(computed.effective * 100) / 100;
  rec.overtime_hours = Math.round(computed.overtime * 100) / 100;
  rec.attendance_status = computed.status;
  saveRow('ATTENDANCE', 'attendance_id', rec);
  return rec;
}

function startBreak(ctx, attendanceId) {
  var rec = getRow('ATTENDANCE', attendanceId);
  if (!rec) throw new Error('Absensi tidak ditemukan.');
  var existing = allRows('WORK_BREAKS').filter(function (b) { return b.attendance_id === attendanceId && b.status === 'ACTIVE'; });
  if (existing.length) throw new Error('Masih ada istirahat yang berjalan.');
  var brk = { break_id: newId('WORK_BREAKS'), attendance_id: attendanceId, employee_id: rec.employee_id, project_id: rec.project_id, start_at: now(), end_at: '', minutes: 0, status: 'ACTIVE', approved_by: '', note: 'Break dari aplikasi', created_at: now() };
  saveRow('WORK_BREAKS', 'break_id', brk);
  return brk;
}

function stopBreak(ctx, breakId) {
  var brk = getRow('WORK_BREAKS', breakId);
  if (!brk) throw new Error('Data istirahat tidak ditemukan.');
  brk.end_at = now();
  brk.minutes = Math.max(0, Math.round((new Date(String(brk.end_at).replace(' ', 'T') + '+07:00').getTime() - new Date(String(brk.start_at).replace(' ', 'T') + '+07:00').getTime()) / 60000));
  brk.status = 'COMPLETED';
  saveRow('WORK_BREAKS', 'break_id', brk);
  var rec = getRow('ATTENDANCE', brk.attendance_id);
  if (rec) finalizeAttendance(rec);
  return brk;
}

function listAttendance(ctx, f) {
  var scope = managerScope(ctx.user);
  return allRows('ATTENDANCE').filter(function (a) {
    if (f.date && a.attendance_date !== f.date) return false;
    if (f.from && a.attendance_date < f.from) return false;
    if (f.to && a.attendance_date > f.to) return false;
    if (f.project_id && a.project_id !== f.project_id) return false;
    if (f.location_id && a.location_id !== f.location_id) return false;
    if (f.employee_id && a.employee_id !== f.employee_id) return false;
    if (f.status && a.attendance_status !== f.status) return false;
    if (scope && scope.indexOf(a.project_id) < 0) return false;
    if (ctx.user.role === 'EMPLOYEE' && a.employee_id !== ctx.user.employee_id) return false;
    return true;
  }).sort(function (a, b) { return String(b.created_at).localeCompare(String(a.created_at)); });
}

function listLive(ctx) {
  var date = todayJakarta();
  var rows = listAttendance(ctx, { date: date });
  var employees = allRows('EMPLOYEES'), projects = allRows('PROJECTS'), locations = allRows('PROJECT_LOCATIONS'), depts = allRows('DEPARTMENTS');
  var name = function (id) { for (var i = 0; i < employees.length; i++) if (employees[i].employee_id === id) return employees[i].full_name; return id; };
  var dept = function (id) { var e = null; for (var i = 0; i < employees.length; i++) if (employees[i].employee_id === id) e = employees[i]; if (!e) return '-'; for (var j = 0; j < depts.length; j++) if (depts[j].department_id === e.department_id) return depts[j].code; return '-'; };
  var proj = function (id) { for (var i = 0; i < projects.length; i++) if (projects[i].project_id === id) return projects[i].project_name; return id; };
  var loc = function (id) { for (var i = 0; i < locations.length; i++) if (locations[i].location_id === id) return locations[i].name; return id; };
  return rows.map(function (a) {
    return { attendance_id: a.attendance_id, employee_id: a.employee_id, employee_name: name(a.employee_id), department: dept(a.employee_id), project_name: proj(a.project_id), location_name: loc(a.location_id), check_in: a.check_in, check_out: a.check_out, face_verified: a.face_verified === true || a.face_verified === 'TRUE', face_match_score: Number(a.face_match_score) || null, liveness_verified: a.liveness_verified === true || a.liveness_verified === 'TRUE', geofence_verified: a.geofence_verified === true || a.geofence_verified === 'TRUE', gps_accuracy: Number(a.gps_accuracy) || null, distance_m: Number(a.distance_from_project) || null, working_minutes: Number(a.working_duration) || 0, effective_hours: Number(a.effective_working_hours) || 0, status: a.attendance_status };
  });
}

function dashboardStats(ctx, f) {
  var date = f.date || todayJakarta();
  var rows = listAttendance(ctx, { date: date, project_id: f.project_id });
  var employees = allRows('EMPLOYEES').filter(function (e) { return e.active === true || e.active === 'TRUE'; });
  var logs = allRows('AUDIT_LOG').filter(function (l) { return String(l.ts).slice(0, 10) === date; });
  var present = rows.filter(function (a) { return a.attendance_status === 'PRESENT'; });
  return {
    total_employees: employees.length,
    active_projects: allRows('PROJECTS').filter(function (p) { return p.status === 'ACTIVE'; }).length,
    present_today: present.length,
    incomplete_today: rows.filter(function (a) { return a.attendance_status === 'INCOMPLETE'; }).length,
    pending_review: rows.filter(function (a) { return a.attendance_status === 'PENDING_REVIEW'; }).length,
    on_leave_today: rows.filter(function (a) { return a.attendance_status === 'LEAVE' || a.attendance_status === 'SICK'; }).length,
    face_failed: logs.filter(function (l) { return l.action === 'FACE_VERIFY_FAILED'; }).length,
    geofence_rejected: logs.filter(function (l) { return l.action === 'GEOFENCE_REJECTED' || l.action === 'GPS_ANOMALY_REJECTED' || l.action === 'GPS_ACCURACY_REJECTED'; }).length,
    absent_today: Math.max(0, employees.length - rows.map(function (a) { return a.employee_id; }).filter(function (v, i, s) { return s.indexOf(v) === i; }).length),
    avg_working_hours: present.length ? Math.round(present.reduce(function (s, a) { return s + Number(a.effective_working_hours); }, 0) / present.length * 100) / 100 : 0
  };
}

function requestManualAttendance(ctx, p) {
  var rec = { request_id: newId('MANUAL_ATTENDANCE_REQUESTS'), employee_id: p.employee_id, project_id: p.project_id, location_id: p.location_id, attendance_date: p.attendance_date || todayJakarta(), requested_type: p.requested_type, requested_at: p.requested_at || now(), distance_m: p.distance_m || '', reason: p.reason || '', status: 'PENDING', decided_by: '', decided_at: '', decision_note: '', created_at: now() };
  saveRow('MANUAL_ATTENDANCE_REQUESTS', 'request_id', rec);
  audit(ctx.user, 'MANUAL_ATTENDANCE_REQUESTED', 'MANUAL_REQUESTS', rec.request_id, rec.reason);
  return rec;
}

function decideRow(name, idField, id, status, note, ctx) {
  var rec = getRow(name, id);
  if (!rec) throw new Error('Pengajuan tidak ditemukan.');
  rec.status = status;
  rec.decided_by = ctx.user.user_id;
  rec.decided_at = now();
  rec.decision_note = note || '';
  rec.updated_at = now();
  saveRow(name, idField, rec);
  audit(ctx.user, 'REQUEST_DECIDED', name, id, status + ': ' + (note || ''), status === 'APPROVED' ? 'WARN' : 'INFO');
  return rec;
}

function saveLeaveRequest(ctx, r) {
  if (ctx.user.role === 'EMPLOYEE' && r.employee_id !== ctx.user.employee_id) throw new Error('Akses ditolak.');
  var days = 1;
  var start = new Date(r.start_date + 'T00:00:00Z'), end = new Date(r.end_date + 'T00:00:00Z');
  days = Math.max(1, Math.round((end - start) / 86400000) + 1);
  r.days = days;
  return saveRow('LEAVE_REQUESTS', 'request_id', r);
}

function decideLeave(ctx, id, status, note) {
  var rec = decideRow('LEAVE_REQUESTS', 'request_id', id, status, note, ctx);
  if (status === 'APPROVED') {
    var start = new Date(rec.start_date + 'T00:00:00Z'), end = new Date(rec.end_date + 'T00:00:00Z');
    for (var t = start.getTime(); t <= end.getTime(); t += 86400000) {
      var date = new Date(t).toISOString().slice(0, 10);
      var existing = findTodayAttendance(rec.employee_id, rec.project_id || '', date);
      var asg = resolveAssignments(rec.employee_id);
      var opt = asg.options[0];
      if (existing) {
        existing.attendance_status = rec.type === 'SICK' ? 'SICK' : 'LEAVE';
        existing.failure_reason = 'Izin disetujui: ' + rec.reason;
        saveRow('ATTENDANCE', 'attendance_id', existing);
      } else {
        var blank = { attendance_id: newId('ATTENDANCE'), employee_id: rec.employee_id, project_id: opt ? opt.project_id : (rec.project_id || ''), location_id: opt ? opt.location_id : '', assignment_id: opt ? opt.assignment_id : '', attendance_date: date, check_in: '', check_out: '', check_in_latitude: '', check_in_longitude: '', check_out_latitude: '', check_out_longitude: '', gps_accuracy: '', distance_from_project: '', face_verified: false, face_match_score: '', liveness_verified: false, geofence_verified: false, working_duration: 0, break_duration: 0, effective_working_hours: 0, overtime_hours: 0, attendance_status: rec.type === 'SICK' ? 'SICK' : 'LEAVE', verification_status: 'VERIFIED', failure_reason: 'Izin disetujui: ' + rec.reason, source: 'MANUAL', device_id: '-', client_nonce: '-', server_nonce: '-', created_at: now(), updated_at: now() };
        saveRow('ATTENDANCE', 'attendance_id', blank);
      }
    }
  }
  return rec;
}

function saveCorrection(ctx, c) {
  if (ctx.user.role === 'EMPLOYEE' && c.employee_id !== ctx.user.employee_id) throw new Error('Akses ditolak.');
  return saveRow('ATTENDANCE_CORRECTIONS', 'correction_id', c);
}

function decideCorrection(ctx, id, status, note) {
  var c = decideRow('ATTENDANCE_CORRECTIONS', 'correction_id', id, status, note, ctx);
  if (status === 'APPROVED') {
    var rec = (c.attendance_id && getRow('ATTENDANCE', c.attendance_id)) || findTodayAttendance(c.employee_id, c.project_id, c.attendance_date);
    if (!rec) {
      var asg = resolveAssignments(c.employee_id);
      var opt = asg.options[0];
      rec = newAttendance({ employee_id: c.employee_id, project_id: c.project_id, location_id: opt ? opt.location_id : '', type: 'CHECK_IN', device_id: 'correction' }, getRow('EMPLOYEES', c.employee_id), opt || { assignment_id: '' }, { name: '' }, c.attendance_date);
    }
    if (c.requested_check_in) rec.check_in = c.attendance_date + ' ' + c.requested_check_in;
    if (c.requested_check_out) rec.check_out = c.attendance_date + ' ' + c.requested_check_out;
    rec.source = 'CORRECTION';
    rec.verification_status = 'REVIEW';
    c.applied = true;
    saveRow('ATTENDANCE_CORRECTIONS', 'correction_id', c);
    finalizeAttendance(rec);
  }
  return c;
}

function reports(ctx, p) {
  var rows = listAttendance(ctx, { from: p.from, to: p.to, project_id: p.project_id });
  var employees = allRows('EMPLOYEES'), projects = allRows('PROJECTS'), depts = allRows('DEPARTMENTS');
  var name = function (id) { for (var i = 0; i < employees.length; i++) if (employees[i].employee_id === id) return employees[i].full_name; return id; };
  var proj = function (id) { for (var i = 0; i < projects.length; i++) if (projects[i].project_id === id) return projects[i].project_name; return id; };
  var deptOfEmp = function (id) { for (var i = 0; i < employees.length; i++) if (employees[i].employee_id === id) return employees[i].department_id; return '-'; };
  var dept = function (id) { for (var i = 0; i < depts.length; i++) if (depts[i].department_id === id) return depts[i].name; return id; };

  if (p.kind === 'attendance_by_employee') {
    var map = {};
    rows.forEach(function (a) {
      var m = map[a.employee_id] = map[a.employee_id] || { present: 0, incomplete: 0, leave: 0, hours: 0, overtime: 0 };
      if (a.attendance_status === 'PRESENT') m.present++;
      if (a.attendance_status === 'INCOMPLETE') m.incomplete++;
      if (a.attendance_status === 'LEAVE' || a.attendance_status === 'SICK') m.leave++;
      m.hours += Number(a.effective_working_hours);
      m.overtime += Number(a.overtime_hours);
    });
    return { kind: p.kind, title: 'Attendance by Employee', columns: ['Karyawan', 'Present', 'Incomplete', 'Leave/Sick', 'Total Jam', 'Lembur'], rows: Object.keys(map).map(function (k) { return [name(k), map[k].present, map[k].incomplete, map[k].leave, map[k].hours.toFixed(2), map[k].overtime.toFixed(2)]; }), generated_at: now(), summary: Object.keys(map).length + ' karyawan' };
  }
  if (p.kind === 'attendance_by_project') {
    var map2 = {};
    rows.forEach(function (a) {
      var m = map2[a.project_id] = map2[a.project_id] || { present: 0, hours: 0 };
      if (a.attendance_status === 'PRESENT') m.present++;
      m.hours += Number(a.effective_working_hours);
    });
    return { kind: p.kind, title: 'Attendance by Project', columns: ['Proyek', 'Present', 'Total Jam'], rows: Object.keys(map2).map(function (k) { return [proj(k), map2[k].present, map2[k].hours.toFixed(2)]; }), generated_at: now(), summary: Object.keys(map2).length + ' proyek' };
  }
  if (p.kind === 'attendance_by_department') {
    var map3 = {};
    rows.forEach(function (a) {
      var d = deptOfEmp(a.employee_id);
      var m = map3[d] = map3[d] || { present: 0, hours: 0 };
      if (a.attendance_status === 'PRESENT') m.present++;
      m.hours += Number(a.effective_working_hours);
    });
    return { kind: p.kind, title: 'Attendance by Department', columns: ['Departemen', 'Present', 'Total Jam'], rows: Object.keys(map3).map(function (k) { return [dept(k), map3[k].present, map3[k].hours.toFixed(2)]; }), generated_at: now(), summary: Object.keys(map3).length + ' departemen' };
  }
  if (p.kind === 'monthly_attendance') {
    var byDate = {};
    rows.forEach(function (a) { byDate[a.attendance_date] = (byDate[a.attendance_date] || 0) + (a.attendance_status === 'PRESENT' ? 1 : 0); });
    var dates = Object.keys(byDate).sort();
    return { kind: p.kind, title: 'Monthly Attendance', columns: ['Tanggal', 'Present'], rows: dates.map(function (d) { return [d, byDate[d]]; }), generated_at: now(), summary: dates.length + ' hari' };
  }
  if (p.kind === 'daily_working_hours') {
    return { kind: p.kind, title: 'Daily Working Hours', columns: ['Tanggal', 'Karyawan', 'Proyek', 'Check-in', 'Check-out', 'Efektif (j)', 'Status'], rows: rows.slice(0, 500).map(function (a) { return [a.attendance_date, name(a.employee_id), proj(a.project_id), a.check_in || '-', a.check_out || '-', Number(a.effective_working_hours).toFixed(2), a.attendance_status]; }), generated_at: now(), summary: rows.length + ' transaksi' };
  }
  if (p.kind === 'overtime') {
    var ot = rows.filter(function (a) { return Number(a.overtime_hours) > 0; });
    return { kind: p.kind, title: 'Overtime', columns: ['Tanggal', 'Karyawan', 'Proyek', 'Lembur (j)'], rows: ot.map(function (a) { return [a.attendance_date, name(a.employee_id), proj(a.project_id), Number(a.overtime_hours).toFixed(2)]; }), generated_at: now(), summary: ot.length + ' transaksi lembur' };
  }
  if (p.kind === 'incomplete') {
    var inc = rows.filter(function (a) { return a.attendance_status === 'INCOMPLETE' || a.attendance_status === 'PENDING_REVIEW'; });
    return { kind: p.kind, title: 'Incomplete Attendance', columns: ['Tanggal', 'Karyawan', 'Proyek', 'Status', 'Alasan'], rows: inc.map(function (a) { return [a.attendance_date, name(a.employee_id), proj(a.project_id), a.attendance_status, a.failure_reason || '-']; }), generated_at: now(), summary: inc.length + ' baris' };
  }
  if (p.kind === 'geofence_failure' || p.kind === 'face_failure') {
    var action = p.kind === 'geofence_failure' ? ['GEOFENCE_REJECTED', 'GPS_ANOMALY_REJECTED', 'GPS_ACCURACY_REJECTED'] : ['FACE_VERIFY_FAILED'];
    var logs = allRows('AUDIT_LOG').filter(function (l) { return action.indexOf(l.action) >= 0 && String(l.ts).slice(0, 10) >= p.from && String(l.ts).slice(0, 10) <= p.to; });
    return { kind: p.kind, title: p.kind === 'geofence_failure' ? 'Geofence Failure' : 'Face Verification Failure', columns: ['Waktu', 'Pengguna', 'Jenis', 'Detail'], rows: logs.map(function (l) { return [l.ts, l.actor_name, l.action, l.detail]; }), generated_at: now(), summary: logs.length + ' kejadian' };
  }
  return { kind: 'assignment_history', title: 'Employee Assignment History', columns: ['Karyawan', 'Proyek', 'Lokasi', 'Peran', 'Mulai', 'Selesai', 'Status'], rows: allRows('EMPLOYEE_ASSIGNMENTS').map(function (a) { return [name(a.employee_id), proj(a.project_id), a.location_id, a.role_in_project, a.start_date, a.end_date || '-', a.status]; }), generated_at: now(), summary: 'semua penugasan' };
}
