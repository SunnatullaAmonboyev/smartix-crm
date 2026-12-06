import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  CreditCard,
  BookOpen,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  Search,
  ShieldCheck,
  Lock,
  LogOut,
} from 'lucide-react';
import { apiRequest, loginWithTelegram, loginWithPassword, restoreSession, logout } from './api';

function fmt(n) {
  return Number(n || 0).toLocaleString('uz-UZ');
}

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [inTelegram, setInTelegram] = useState(false);
  const [actualRole, setActualRole] = useState(null);
  const [role, setRole] = useState('parent');
  const [tab, setTab] = useState('dashboard');
  const [statusMsg, setStatusMsg] = useState('');

  const [passwordInput, setPasswordInput] = useState('');
  const [loginError, setLoginError] = useState('');
  const [loginLoading, setLoginLoading] = useState(false);

  const [subjects, setSubjects] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [groups, setGroups] = useState([]);
  const [students, setStudents] = useState([]);
  const [payments, setPayments] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [myAttendance, setMyAttendance] = useState([]);
  const [lms, setLms] = useState([]);

  const [search, setSearch] = useState('');
  const [editingStudentId, setEditingStudentId] = useState(null);
  const [studentForm, setStudentForm] = useState({
    full_name: '', phone: '', school: '', grade: '', group_id: '', father: '', mother: '', brother: '',
  });
  const [subjectName, setSubjectName] = useState('');
  const [editingSubjectId, setEditingSubjectId] = useState(null);
  const [groupForm, setGroupForm] = useState({ name: '', subject_id: '', monthly_fee: '' });
  const [teacherForm, setTeacherForm] = useState({ full_name: '', telegram_id: '', phone: '' });
  const [txForm, setTxForm] = useState({ type: 'expense', scope: 'center', category: '', amount: '', method: 'cash', description: '' });
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [lmsForm, setLmsForm] = useState({ subject_id: '', title: '', type: 'video', url: '' });

  useEffect(() => {
    const tg = window.Telegram?.WebApp;
    const hasTg = Boolean(tg && tg.initData);
    setInTelegram(hasTg);
    if (tg) {
      tg.ready();
      tg.expand();
    }

    async function initAuth() {
      try {
        let user = null;
        if (hasTg) {
          user = await loginWithTelegram();
        } else {
          user = await restoreSession();
        }
        if (user) {
          setActualRole(user.role);
          setRole(user.role);
          setTab(user.role === 'admin' || user.role === 'teacher' ? 'dashboard' : 'lms');
          await loadLiveData(user.role);
        }
      } catch {}
      setAuthChecked(true);
    }

    initAuth();
  }, []);

  async function loadLiveData(userRole) {
    try {
      const subRes = await apiRequest('/crm/subjects');
      if (subRes.subjects) {
        setSubjects(subRes.subjects);
        if (subRes.subjects[0]) {
          setGroupForm((g) => ({ ...g, subject_id: subRes.subjects[0].id }));
          setLmsForm((l) => ({ ...l, subject_id: subRes.subjects[0].id }));
        }
      }

      if (userRole === 'admin' || userRole === 'teacher') {
        const [stuRes, grpRes, finRes, payRes, lmsRes] = await Promise.all([
          apiRequest('/crm/students'),
          apiRequest('/crm/groups'),
          apiRequest('/finance/summary'),
          apiRequest('/finance/payments'),
          apiRequest('/lms/materials'),
        ]);
        if (stuRes.students) {
          setStudents(stuRes.students.map((s) => ({
            ...s,
            group_id: s.enrollments?.[0]?.group_id || '',
            attended_cycle: s.enrollments?.[0]?.lessons_attended_in_cycle || 0,
            current_cycle: s.enrollments?.[0]?.current_cycle || 1,
            contacts: s.student_contacts || [],
          })));
        }
        if (grpRes.groups) {
          setGroups(grpRes.groups);
          if (grpRes.groups[0]) {
            setSelectedGroupId(grpRes.groups[0].id);
            setStudentForm((sf) => ({ ...sf, group_id: grpRes.groups[0].id }));
          }
        }
        if (finRes.recentTransactions) setTransactions(finRes.recentTransactions);
        if (payRes.payments) setPayments(payRes.payments);
        if (lmsRes.materials) setLms(lmsRes.materials);
        if (userRole === 'admin') {
          const tRes = await apiRequest('/crm/teachers');
          if (tRes.teachers) setTeachers(tRes.teachers);
        }
      } else {
        const [attRes, matRes, payRes] = await Promise.all([
          apiRequest('/attendance/my'),
          apiRequest('/lms/materials'),
          apiRequest('/finance/payments'),
        ]);
        if (attRes.records) setMyAttendance(attRes.records);
        if (matRes.materials) setLms(matRes.materials);
        if (payRes.payments) setPayments(payRes.payments);
      }
    } catch (err) {
      notify(err.message);
    }
  }

  function notify(msg) {
    setStatusMsg(msg);
    setTimeout(() => setStatusMsg(''), 3500);
  }

  async function handleAdminLogin(e) {
    e.preventDefault();
    setLoginError('');
    setLoginLoading(true);
    try {
      const user = await loginWithPassword(passwordInput);
      setActualRole(user.role);
      setRole(user.role);
      setTab('dashboard');
      setPasswordInput('');
      await loadLiveData(user.role);
    } catch (err) {
      setLoginError(err.message || 'Parol noto‘g‘ri');
    } finally {
      setLoginLoading(false);
    }
  }

  function handleLogout() {
    logout();
    setActualRole(null);
    setRole('parent');
  }

  const centerIncome = transactions.filter((t) => t.type === 'income').reduce((a, b) => a + Number(b.amount), 0);
  const centerExpense = transactions.filter((t) => t.type === 'expense' && t.scope === 'center').reduce((a, b) => a + Number(b.amount), 0);
  const personalExpense = transactions.filter((t) => t.type === 'expense' && t.scope === 'personal').reduce((a, b) => a + Number(b.amount), 0);
  const netProfit = centerIncome - centerExpense;
  const maxChart = Math.max(centerIncome, centerExpense, personalExpense, 1);

  async function handleSaveStudent(e) {
    e.preventDefault();
    if (!studentForm.full_name.trim()) return;
    try {
      const contacts = [
        studentForm.father && { relation: 'father', phone: studentForm.father },
        studentForm.mother && { relation: 'mother', phone: studentForm.mother },
        studentForm.brother && { relation: 'brother', phone: studentForm.brother },
      ].filter(Boolean);

      if (editingStudentId) {
        await apiRequest(`/crm/students/${editingStudentId}`, { method: 'PUT', body: JSON.stringify(studentForm) });
        setEditingStudentId(null);
        notify('O‘quvchi ma’lumoti yangilandi');
      } else {
        await apiRequest('/crm/students', { method: 'POST', body: JSON.stringify({ ...studentForm, contacts }) });
        notify('Yangi o‘quvchi va 4 xonali ID yaratildi');
      }
      setStudentForm({ full_name: '', phone: '', school: '', grade: '', group_id: groups[0]?.id || '', father: '', mother: '', brother: '' });
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleDeleteStudent(id) {
    try {
      await apiRequest(`/crm/students/${id}`, { method: 'DELETE' });
      setStudents((prev) => prev.filter((s) => s.id !== id));
      notify('O‘quvchi ro‘yxatdan chiqarildi');
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleSaveSubject(e) {
    e.preventDefault();
    if (!subjectName.trim()) return;
    try {
      if (editingSubjectId) {
        await apiRequest(`/crm/subjects/${editingSubjectId}`, { method: 'PUT', body: JSON.stringify({ name: subjectName }) });
        setEditingSubjectId(null);
        notify('Fan tahrirlandi');
      } else {
        await apiRequest('/crm/subjects', { method: 'POST', body: JSON.stringify({ name: subjectName }) });
        notify('Yangi fan qo‘shildi');
      }
      setSubjectName('');
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleDeleteSubject(id) {
    try {
      await apiRequest(`/crm/subjects/${id}`, { method: 'DELETE' });
      setSubjects((prev) => prev.filter((s) => s.id !== id));
      notify('Fan o‘chirildi');
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleAddGroup(e) {
    e.preventDefault();
    if (!groupForm.name.trim()) return;
    try {
      await apiRequest('/crm/groups', { method: 'POST', body: JSON.stringify(groupForm) });
      setGroupForm({ name: '', subject_id: subjects[0]?.id || '', monthly_fee: '' });
      notify('Yangi guruh yaratildi');
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleAddTeacher(e) {
    e.preventDefault();
    if (!teacherForm.full_name.trim() || !teacherForm.telegram_id) return;
    try {
      await apiRequest('/crm/teachers', { method: 'POST', body: JSON.stringify(teacherForm) });
      setTeacherForm({ full_name: '', telegram_id: '', phone: '' });
      notify('O‘qituvchi qo‘shildi');
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function markAttendance(studentId, status) {
    try {
      await apiRequest('/attendance/mark', {
        method: 'POST',
        body: JSON.stringify({ group_id: selectedGroupId, records: [{ student_id: studentId, status }] }),
      });
      notify(`Davomat saqlandi: ${status.toUpperCase()}`);
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function confirmPayment(paymentId) {
    try {
      await apiRequest(`/finance/payments/${paymentId}/confirm`, { method: 'POST' });
      notify('To‘lov tasdiqlandi va yangi 13 darslik sikl boshlandi!');
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleAddTransaction(e) {
    e.preventDefault();
    if (!txForm.category.trim() || !txForm.amount) return;
    try {
      await apiRequest('/finance/transactions', { method: 'POST', body: JSON.stringify(txForm) });
      setTxForm({ type: 'expense', scope: 'center', category: '', amount: '', method: 'cash', description: '' });
      notify('Moliyaviy yozuv saqlandi');
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleAddLms(e) {
    e.preventDefault();
    if (!lmsForm.title.trim()) return;
    try {
      await apiRequest('/lms/materials', {
        method: 'POST',
        body: JSON.stringify({
          subject_id: lmsForm.subject_id,
          title: lmsForm.title,
          material_type: lmsForm.type,
          content_url: lmsForm.url,
        }),
      });
      setLmsForm({ subject_id: subjects[0]?.id || '', title: '', type: 'video', url: '' });
      notify('LMS materiali saqlandi');
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  if (!authChecked) {
    return (
      <div className="app-shell" style={{ textAlign: 'center', paddingTop: 80 }}>
        <div className="brand-title">SMARTIX TEACHER CRM</div>
        <div style={{ color: 'var(--text-muted)', marginTop: 8 }}>Yuklanmoqda...</div>
      </div>
    );
  }

  // Brauzerda kirilganda parol so'rash (begonalar kira olmaydi!)
  if (!actualRole && !inTelegram) {
    return (
      <div className="app-shell" style={{ maxWidth: 420, paddingTop: 60 }}>
        <div className="card" style={{ borderColor: 'var(--border-gold)' }}>
          <div className="brand" style={{ marginBottom: 18 }}>
            <div className="brand-badge">S</div>
            <div>
              <div className="brand-title">SMARTIX TEACHER CRM</div>
              <div className="brand-sub">Admin Web Paneli</div>
            </div>
          </div>
          <form onSubmit={handleAdminLogin}>
            <div style={{ marginBottom: 12 }}>
              <input
                className="input"
                type="password"
                placeholder="Admin parolini kiriting..."
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                autoFocus
              />
            </div>
            {loginError && (
              <div style={{ color: 'var(--red)', fontSize: 13, marginBottom: 10 }}>{loginError}</div>
            )}
            <button className="btn btn-gold" style={{ width: '100%' }} type="submit" disabled={loginLoading}>
              <Lock size={15} /> {loginLoading ? 'Tekshirilmoqda...' : 'Kirish'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  const filteredStudents = students.filter(
    (s) => s.full_name.toLowerCase().includes(search.toLowerCase()) || String(s.student_code).includes(search)
  );

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-badge">S</div>
          <div>
            <div className="brand-title">SMARTIX TEACHER CRM</div>
            <div className="brand-sub">
              {actualRole === 'admin' ? '🛡 Admin Kabineti' : actualRole === 'teacher' ? '📚 O‘qituvchi Kabineti' : '🎓 Ota-ona / O‘quvchi Kabineti'}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {actualRole === 'admin' && (
            <div className="role-pills">
              {[
                { id: 'admin', label: 'Admin' },
                { id: 'teacher', label: 'O‘qituvchi' },
                { id: 'parent', label: 'Ota-ona' },
              ].map((r) => (
                <button
                  key={r.id}
                  className={`role-pill ${role === r.id ? 'active' : ''}`}
                  onClick={() => {
                    setRole(r.id);
                    setTab(r.id === 'admin' || r.id === 'teacher' ? 'dashboard' : 'lms');
                  }}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
          {!inTelegram && actualRole && (
            <button className="btn btn-ghost btn-sm" onClick={handleLogout}>
              <LogOut size={14} /> Chiqish
            </button>
          )}
        </div>
      </header>

      {statusMsg && (
        <div className="card" style={{ borderColor: 'var(--gold)', background: 'var(--gold-soft)', padding: '10px 14px' }}>
          <ShieldCheck size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />
          {statusMsg}
        </div>
      )}

      <nav className="nav-tabs">
        {(role === 'admin' || role === 'teacher') ? (
          <>
            <button className={`nav-tab ${tab === 'dashboard' ? 'active' : ''}`} onClick={() => setTab('dashboard')}>
              <LayoutDashboard size={16} /> Moliya & Tahlil
            </button>
            <button className={`nav-tab ${tab === 'crm' ? 'active' : ''}`} onClick={() => setTab('crm')}>
              <Users size={16} /> CRM & Boshqaruv
            </button>
            <button className={`nav-tab ${tab === 'attendance' ? 'active' : ''}`} onClick={() => setTab('attendance')}>
              <CalendarCheck size={16} /> Davomat (13 dars)
            </button>
            <button className={`nav-tab ${tab === 'payments' ? 'active' : ''}`} onClick={() => setTab('payments')}>
              <CreditCard size={16} /> To‘lovlar
            </button>
            <button className={`nav-tab ${tab === 'lms' ? 'active' : ''}`} onClick={() => setTab('lms')}>
              <BookOpen size={16} /> LMS Darsliklar
            </button>
          </>
        ) : (
          <button className="nav-tab active">
            <CalendarCheck size={16} /> Keldi-Ketdi & Natijalar
          </button>
        )}
      </nav>

      {/* 1. MOLIYA */}
      {tab === 'dashboard' && (role === 'admin' || role === 'teacher') && (
        <>
          <div className="grid-stats">
            <div className="stat-card">
              <div className="stat-label">Markaz tushumi</div>
              <div className="stat-value" style={{ color: 'var(--green)' }}>+{fmt(centerIncome)} so‘m</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Markaz xarajati</div>
              <div className="stat-value" style={{ color: 'var(--red)' }}>-{fmt(centerExpense)} so‘m</div>
            </div>
            <div className="stat-card gold">
              <div className="stat-label">Sof foyda (Markaz)</div>
              <div className="stat-value" style={{ color: 'var(--gold)' }}>{fmt(netProfit)} so‘m</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Shaxsiy xarajat</div>
              <div className="stat-value" style={{ color: 'var(--amber)' }}>{fmt(personalExpense)} so‘m</div>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title">Moliyaviy ko‘rsatkichlar grafigi</div></div>
            <div className="bar-chart">
              <div className="bar-row">
                <span>Tushum</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(centerIncome / maxChart) * 100}%`, background: 'var(--green)' }} /></div>
                <span>{fmt(centerIncome)}</span>
              </div>
              <div className="bar-row">
                <span>Markaz xarajati</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(centerExpense / maxChart) * 100}%`, background: 'var(--red)' }} /></div>
                <span>{fmt(centerExpense)}</span>
              </div>
              <div className="bar-row">
                <span>Shaxsiy xarajat</span>
                <div className="bar-track"><div className="bar-fill" style={{ width: `${(personalExpense / maxChart) * 100}%`, background: 'var(--amber)' }} /></div>
                <span>{fmt(personalExpense)}</span>
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title">Kunlik tushum yoki xarajat kiritish</div></div>
            <form onSubmit={handleAddTransaction}>
              <div className="form-grid">
                <select className="select" value={txForm.type} onChange={(e) => setTxForm({ ...txForm, type: e.target.value })}>
                  <option value="expense">Xarajat (-)</option>
                  <option value="income">Tushum (+)</option>
                </select>
                <select className="select" value={txForm.scope} onChange={(e) => setTxForm({ ...txForm, scope: e.target.value })}>
                  <option value="center">Markaz (Ish)</option>
                  <option value="personal">Shaxsiy</option>
                </select>
                <input className="input" placeholder="Kategoriya (masalan: Ijara)" value={txForm.category} onChange={(e) => setTxForm({ ...txForm, category: e.target.value })} />
                <input className="input" type="number" placeholder="Summa (so‘m)" value={txForm.amount} onChange={(e) => setTxForm({ ...txForm, amount: e.target.value })} />
                <select className="select" value={txForm.method} onChange={(e) => setTxForm({ ...txForm, method: e.target.value })}>
                  <option value="cash">Naqd</option>
                  <option value="card">Plastik karta</option>
                </select>
                <input className="input" placeholder="Izoh" value={txForm.description} onChange={(e) => setTxForm({ ...txForm, description: e.target.value })} />
              </div>
              <button className="btn btn-gold" type="submit"><Plus size={16} /> Saqlash</button>
            </form>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title">So‘nggi amaliyotlar</div></div>
            {transactions.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Hozircha amaliyotlar yo‘q.</div>
            ) : (
              transactions.map((t) => (
                <div className="list-item" key={t.id}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{t.category} <span className="badge badge-blue">{t.scope === 'personal' ? 'Shaxsiy' : 'Markaz'}</span></div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{t.transaction_date || t.date} · {t.description || 'Izohsiz'}</div>
                  </div>
                  <div style={{ fontWeight: 700, color: t.type === 'income' ? 'var(--green)' : 'var(--red)' }}>
                    {t.type === 'income' ? '+' : '-'}{fmt(t.amount)} so‘m
                  </div>
                </div>
              ))
            )}
          </div>
        </>
      )}

      {/* 2. CRM */}
      {tab === 'crm' && (role === 'admin' || role === 'teacher') && (
        <>
          <div className="card">
            <div className="card-header">
              <div className="card-title">{editingStudentId ? 'O‘quvchini tahrirlash' : 'Yangi o‘quvchi qo‘shish'}</div>
            </div>
            <form onSubmit={handleSaveStudent}>
              <div className="form-grid">
                <input className="input" placeholder="Ism-familiya *" value={studentForm.full_name} onChange={(e) => setStudentForm({ ...studentForm, full_name: e.target.value })} />
                <input className="input" placeholder="O‘quvchi telefoni" value={studentForm.phone} onChange={(e) => setStudentForm({ ...studentForm, phone: e.target.value })} />
                <input className="input" placeholder="Maktab" value={studentForm.school} onChange={(e) => setStudentForm({ ...studentForm, school: e.target.value })} />
                <input className="input" placeholder="Sinf" value={studentForm.grade} onChange={(e) => setStudentForm({ ...studentForm, grade: e.target.value })} />
                <select className="select" value={studentForm.group_id} onChange={(e) => setStudentForm({ ...studentForm, group_id: e.target.value })}>
                  <option value="">Guruh tanlang...</option>
                  {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <input className="input" placeholder="Otasi telefoni (+998...)" value={studentForm.father} onChange={(e) => setStudentForm({ ...studentForm, father: e.target.value })} />
                <input className="input" placeholder="Onasi telefoni (+998...)" value={studentForm.mother} onChange={(e) => setStudentForm({ ...studentForm, mother: e.target.value })} />
                <input className="input" placeholder="Akasi / qarindosh telefoni" value={studentForm.brother} onChange={(e) => setStudentForm({ ...studentForm, brother: e.target.value })} />
              </div>
              <button className="btn btn-primary" type="submit"><Plus size={16} /> {editingStudentId ? 'Yangilash' : 'Qo‘shish (4 xonali ID beriladi)'}</button>
            </form>
          </div>

          <div className="card">
            <div className="card-header">
              <div className="card-title">O‘quvchilar ro‘yxati ({filteredStudents.length})</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Search size={15} color="var(--text-muted)" />
                <input className="input" style={{ width: 190 }} placeholder="Ism yoki 4 xonali ID..." value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>
            {filteredStudents.map((s) => (
              <div className="list-item" key={s.id}>
                <div>
                  <div style={{ fontWeight: 600 }}>{s.full_name} <span className="badge badge-gold">ID: {s.student_code}</span></div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    {s.school || '-'} · {s.grade || '-'} · Oila raqamlari: {(s.contacts || []).length} ta
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-ghost btn-sm" onClick={() => { setEditingStudentId(s.id); setStudentForm({ ...studentForm, full_name: s.full_name, phone: s.phone || '', school: s.school || '', grade: s.grade || '', group_id: s.group_id || '' }); }}>
                    <Pencil size={13} />
                  </button>
                  {role === 'admin' && (
                    <button className="btn btn-danger btn-sm" onClick={() => handleDeleteStudent(s.id)}><Trash2 size={13} /></button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {role === 'admin' && (
            <>
              <div className="card">
                <div className="card-header"><div className="card-title">Fanlarni boshqarish</div></div>
                <form onSubmit={handleSaveSubject} style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
                  <input className="input" placeholder="Fan nomi..." value={subjectName} onChange={(e) => setSubjectName(e.target.value)} />
                  <button className="btn btn-gold" type="submit">{editingSubjectId ? 'Saqlash' : 'Qo‘shish'}</button>
                </form>
                {subjects.map((sub) => (
                  <div className="list-item" key={sub.id}>
                    <span>{sub.name}</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => { setEditingSubjectId(sub.id); setSubjectName(sub.name); }}><Pencil size={13} /></button>
                      <button className="btn btn-danger btn-sm" onClick={() => handleDeleteSubject(sub.id)}><Trash2 size={13} /></button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="card">
                <div className="card-header"><div className="card-title">Guruhlar va O‘qituvchilar</div></div>
                <form onSubmit={handleAddGroup} className="form-grid">
                  <input className="input" placeholder="Yangi guruh nomi" value={groupForm.name} onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })} />
                  <select className="select" value={groupForm.subject_id} onChange={(e) => setGroupForm({ ...groupForm, subject_id: e.target.value })}>
                    <option value="">Fan tanlang...</option>
                    {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <input className="input" type="number" placeholder="13 dars narxi (so‘m)" value={groupForm.monthly_fee} onChange={(e) => setGroupForm({ ...groupForm, monthly_fee: e.target.value })} />
                  <button className="btn btn-primary" type="submit">Guruh qo‘shish</button>
                </form>
                <form onSubmit={handleAddTeacher} className="form-grid" style={{ marginTop: 12 }}>
                  <input className="input" placeholder="O‘qituvchi ismi" value={teacherForm.full_name} onChange={(e) => setTeacherForm({ ...teacherForm, full_name: e.target.value })} />
                  <input className="input" placeholder="Telegram ID" value={teacherForm.telegram_id} onChange={(e) => setTeacherForm({ ...teacherForm, telegram_id: e.target.value })} />
                  <input className="input" placeholder="Telefon" value={teacherForm.phone} onChange={(e) => setTeacherForm({ ...teacherForm, phone: e.target.value })} />
                  <button className="btn btn-gold" type="submit">O‘qituvchi qo‘shish</button>
                </form>
                {teachers.map((t) => (
                  <div className="list-item" key={t.id}>
                    <span>{t.full_name} <span className="badge badge-blue">{t.role}</span></span>
                    {t.role !== 'admin' && (
                      <button className="btn btn-danger btn-sm" onClick={() => setTeachers((p) => p.filter((x) => x.id !== t.id))}><Trash2 size={13} /></button>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}

      {/* 3. DAVOMAT */}
      {tab === 'attendance' && (role === 'admin' || role === 'teacher') && (
        <div className="card">
          <div className="card-header">
            <div className="card-title">Kunlik keldi-ketdi (13 darslik hisob)</div>
            <select className="select" style={{ width: 220 }} value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)}>
              <option value="">Guruh tanlang...</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
          </div>
          {students.map((s) => {
            const left = 13 - (s.attended_cycle || 0);
            return (
              <div className="list-item" key={s.id}>
                <div>
                  <div style={{ fontWeight: 600 }}>{s.full_name} <span className="badge badge-gold">ID: {s.student_code}</span></div>
                  <div style={{ marginTop: 4 }}>
                    <span className={`badge ${left <= 0 ? 'badge-red' : left <= 3 ? 'badge-amber' : 'badge-green'}`}>
                      {s.attended_cycle || 0} / 13 dars {left <= 3 && left > 0 ? `(To‘lovga ${left} dars qoldi!)` : left <= 0 ? '(To‘lov vaqti keldi!)' : ''}
                    </span>
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button className="btn btn-primary btn-sm" onClick={() => markAttendance(s.id, 'keldi')}>Keldi</button>
                  <button className="btn btn-danger btn-sm" onClick={() => markAttendance(s.id, 'kelmadi')}>Kelmadi</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => markAttendance(s.id, 'sababli')}>Sababli</button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 4. TO'LOVLAR */}
      {tab === 'payments' && (role === 'admin' || role === 'teacher') && (
        <div className="card">
          <div className="card-header"><div className="card-title">To‘lovlar nazorati (Admin tasdig‘i)</div></div>
          {payments.map((p) => (
            <div className="list-item" key={p.id}>
              <div>
                <div style={{ fontWeight: 600 }}>{p.students?.full_name || p.student_name} — {fmt(p.amount)} so‘m</div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  {p.groups?.name || p.group_name} · {p.cycle_number || p.cycle}-sikl
                </div>
              </div>
              {p.status === 'confirmed' ? (
                <span className="badge badge-green">Tasdiqlangan</span>
              ) : role === 'admin' ? (
                <button className="btn btn-gold btn-sm" onClick={() => confirmPayment(p.id)}>
                  <CheckCircle2 size={14} /> Tasdiqlash
                </button>
              ) : (
                <span className="badge badge-amber">Kutilmoqda</span>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 5. LMS VA OTA-ONA / O'QUVCHI */}
      {(tab === 'lms' || (role !== 'admin' && role !== 'teacher')) && (
        <>
          {(role === 'parent' || role === 'student') && (
            <div className="card">
              <div className="card-header"><div className="card-title">Keldi-ketdi tarixi</div></div>
              {myAttendance.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                  Davomat ma’lumotlari dars belgilangandan so‘ng bu yerda ko‘rinadi.
                </div>
              ) : (
                myAttendance.map((a) => (
                  <div className="list-item" key={a.id}>
                    <div>
                      <div style={{ fontWeight: 600 }}>{a.lessons?.groups?.name || 'Dars'}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{a.lessons?.lesson_date} · {a.lessons?.topic || ''}</div>
                    </div>
                    <span className={`badge ${a.status === 'keldi' ? 'badge-green' : a.status === 'kelmadi' ? 'badge-red' : 'badge-amber'}`}>
                      {a.status.toUpperCase()}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

          {(role === 'admin' || role === 'teacher') && (
            <div className="card">
              <div className="card-header"><div className="card-title">Yangi darslik / video / test qo‘shish</div></div>
              <form onSubmit={handleAddLms}>
                <div className="form-grid">
                  <select className="select" value={lmsForm.subject_id} onChange={(e) => setLmsForm({ ...lmsForm, subject_id: e.target.value })}>
                    <option value="">Fan tanlang...</option>
                    {subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                  <select className="select" value={lmsForm.type} onChange={(e) => setLmsForm({ ...lmsForm, type: e.target.value })}>
                    <option value="video">Video dars</option>
                    <option value="theory">Nazariya</option>
                    <option value="exercise">Mashq</option>
                    <option value="test">Test</option>
                  </select>
                  <input className="input" placeholder="Mavzu nomi" value={lmsForm.title} onChange={(e) => setLmsForm({ ...lmsForm, title: e.target.value })} />
                  <input className="input" placeholder="Havola (YouTube / PDF)" value={lmsForm.url} onChange={(e) => setLmsForm({ ...lmsForm, url: e.target.value })} />
                </div>
                <button className="btn btn-primary" type="submit"><Plus size={16} /> Qo‘shish</button>
              </form>
            </div>
          )}

          <div className="card">
            <div className="card-header"><div className="card-title">O‘quv materiallari va natijalar</div></div>
            {lms.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Hozircha materiallar kiritilmagan.</div>
            ) : (
              lms.map((m) => (
                <div className="list-item" key={m.id}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{m.title} <span className="badge badge-blue">{m.material_type || m.type}</span></div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Natija: {m.score || '-'}</div>
                  </div>
                  {(m.content_url || m.url) && (
                    <a href={m.content_url || m.url} target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm">Ochish</a>
                  )}
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}