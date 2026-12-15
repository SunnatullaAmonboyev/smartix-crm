import { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  CreditCard,
  BookOpen,
  Trophy,
  Plus,
  Pencil,
  Trash2,
  Search,
  ShieldCheck,
  LogOut,
  Send,
  Save,
} from 'lucide-react';
import { apiRequest, loginWithTelegram, loginWithPassword, restoreSession, logout } from './api';
import PortalApp, { PortalLogin } from './PortalApp';

function fmt(n) {
  return Number(n || 0).toLocaleString('uz-UZ');
}

function getTashkentShifted(offsetMs = 0) {
  return new Date(Date.now() + 5 * 3600 * 1000 + offsetMs);
}

function getTashkentMonth() {
  return getTashkentShifted().toISOString().slice(0, 7);
}

function getTashkentDay() {
  return getTashkentShifted().toISOString().slice(0, 10);
}

function getTashkentDateTimeLocal(offsetMs = 0) {
  return getTashkentShifted(offsetMs).toISOString().slice(0, 16);
}

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [inTelegram] = useState(() => Boolean(window.Telegram?.WebApp?.initData));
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
  const [transactions, setTransactions] = useState([]);
  const [myAttendance, setMyAttendance] = useState([]);
  const [lms, setLms] = useState([]);

  // Oylik davomat (Tarteeb jadvali)
  const currentMonth = getTashkentMonth();
  const [attMonth, setAttMonth] = useState(currentMonth);
  const [attGridData, setAttGridData] = useState({ daysInMonth: 31, students: [], grid: {} });

  // Oylik to'lovlar (Tarteeb jadvali)
  const [payMonth, setPayMonth] = useState(currentMonth);
  const [payData, setPayData] = useState({ total: 0, rows: [] });
  const [payEdits, setPayEdits] = useState({});
  const [selectedDebtors, setSelectedDebtors] = useState([]);
  const [autoNotify, setAutoNotify] = useState(true);

  // Onlayn Testlar & Oylik Reyting
  const [tests, setTests] = useState([]);
  const [testForm, setTestForm] = useState({
    title: '',
    answer_key: '',
    starts_at: getTashkentDateTimeLocal(),
    ends_at: getTashkentDateTimeLocal(2 * 3600 * 1000),
  });
  const [activeReport, setActiveReport] = useState(null);
  const [leaderboard, setLeaderboard] = useState([]);
  const [publishingId, setPublishingId] = useState(null);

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
          if (user.role !== 'admin' && user.role !== 'teacher') {
            await loadLiveData(user.role);
          }
        }
      } catch (error) {
        setLoginError(error.message || 'Tizimga ulanib bo‘lmadi');
      }
      setAuthChecked(true);
    }

    initAuth();
  }, []);

  const loadTestsAndBoard = useCallback(async () => {
    try {
      const [tRes, lRes] = await Promise.allSettled([
        apiRequest('/tests'),
        apiRequest('/tests/monthly/leaderboard'),
      ]);
      if (tRes.status === 'fulfilled' && tRes.value?.tests) setTests(tRes.value.tests);
      if (lRes.status === 'fulfilled' && lRes.value?.leaderboard) setLeaderboard(lRes.value.leaderboard);
    } catch (error) {
      notify(error.message || 'Test ma’lumotlarini yuklab bo‘lmadi');
    }
  }, []);

  const loadMonthlyPayments = useCallback(async (groupId, month) => {
    try {
      const res = await apiRequest(`/finance/monthly-payments?group_id=${groupId}&month=${month}`);
      setPayData(res);
      const grp = groups.find((g) => g.id === groupId);
      const defaultFee = grp ? String(grp.monthly_fee || 0) : '0';
      const initialEdits = {};
      for (const r of res.rows || []) {
        initialEdits[r.student_id] = {
          amount: r.amount > 0 ? String(r.amount) : defaultFee,
          paid_date: r.paid_date || getTashkentDay(),
        };
      }
      setPayEdits(initialEdits);
      setSelectedDebtors([]);
    } catch (error) {
      notify(error.message || 'To‘lovlarni yuklab bo‘lmadi');
    }
  }, [groups]);

  useEffect(() => {
    let active = true;
    if ((role === 'admin' || role === 'teacher') && selectedGroupId) {
      if (tab === 'attendance') {
        apiRequest(`/attendance/month?group_id=${selectedGroupId}&month=${attMonth}`)
          .then((result) => {
            if (active) setAttGridData(result);
          })
          .catch((error) => {
            if (active) notify(error.message || 'Davomatni yuklab bo‘lmadi');
          });
      }
      if (tab === 'payments') {
        apiRequest(`/finance/monthly-payments?group_id=${selectedGroupId}&month=${payMonth}`)
          .then((result) => {
            if (!active) return;
            setPayData(result);
            const group = groups.find((item) => item.id === selectedGroupId);
            const defaultFee = group ? String(group.monthly_fee || 0) : '0';
            const initialEdits = {};
            for (const row of result.rows || []) {
              initialEdits[row.student_id] = {
                amount: row.amount > 0 ? String(row.amount) : defaultFee,
                paid_date: row.paid_date || getTashkentDay(),
              };
            }
            setPayEdits(initialEdits);
            setSelectedDebtors([]);
          })
          .catch((error) => {
            if (active) notify(error.message || 'To‘lovlarni yuklab bo‘lmadi');
          });
      }
    }
    if ((role === 'admin' || role === 'teacher') && tab === 'tests') {
      Promise.allSettled([
        apiRequest('/tests'),
        apiRequest('/tests/monthly/leaderboard'),
      ]).then(([testsResult, leaderboardResult]) => {
        if (!active) return;
        if (testsResult.status === 'fulfilled' && testsResult.value?.tests) {
          setTests(testsResult.value.tests);
        }
        if (leaderboardResult.status === 'fulfilled' && leaderboardResult.value?.leaderboard) {
          setLeaderboard(leaderboardResult.value.leaderboard);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [tab, selectedGroupId, attMonth, payMonth, role, groups]);

  async function loadLiveData(userRole) {
    try {
      const subRes = await apiRequest('/crm/subjects');
      if (subRes.subjects) {
        setSubjects(subRes.subjects);
        if (subRes.subjects[0]) {
          setGroupForm((g) => ({ ...g, subject_id: g.subject_id || subRes.subjects[0].id }));
          setLmsForm((l) => ({ ...l, subject_id: l.subject_id || subRes.subjects[0].id }));
        }
      }

      if (userRole === 'admin' || userRole === 'teacher') {
        const [stuRes, grpRes, finRes, lmsRes] = await Promise.all([
          apiRequest('/crm/students'),
          apiRequest('/crm/groups'),
          apiRequest('/finance/summary'),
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
            setSelectedGroupId((prev) => prev || grpRes.groups[0].id);
            setStudentForm((sf) => ({ ...sf, group_id: sf.group_id || grpRes.groups[0].id }));
          }
        }
        if (finRes.recentTransactions) setTransactions(finRes.recentTransactions);
        if (lmsRes.materials) setLms(lmsRes.materials);
        if (userRole === 'admin') {
          const tRes = await apiRequest('/crm/teachers');
          if (tRes.teachers) setTeachers(tRes.teachers);
        }
      } else {
        const [attRes, matRes] = await Promise.all([
          apiRequest('/attendance/my'),
          apiRequest('/lms/materials'),
        ]);
        if (attRes.records) setMyAttendance(attRes.records);
        if (matRes.materials) setLms(matRes.materials);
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
      if (user.role !== 'admin' && user.role !== 'teacher') {
        await loadLiveData(user.role);
      }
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

  async function toggleDayAttendance(studentId, day) {
    const dateStr = `${attMonth}-${String(day).padStart(2, '0')}`;
    const prevStatus = attGridData.grid?.[dateStr]?.[studentId];
    const nextStatus = !prevStatus ? 'keldi' : prevStatus === 'keldi' ? 'kelmadi' : prevStatus === 'kelmadi' ? 'sababli' : 'keldi';

    setAttGridData((prev) => ({
      ...prev,
      grid: {
        ...prev.grid,
        [dateStr]: { ...(prev.grid[dateStr] || {}), [studentId]: nextStatus },
      },
    }));

    try {
      await apiRequest('/attendance/mark', {
        method: 'POST',
        body: JSON.stringify({
          group_id: selectedGroupId,
          lesson_date: dateStr,
          records: [{ student_id: studentId, status: nextStatus }],
          send_notify: true,
        }),
      });
      notify(`${dateStr}: ${nextStatus.toUpperCase()} saqlandi va Telegramga yuborildi`);
    } catch (err) {
      setAttGridData((prev) => ({
        ...prev,
        grid: {
          ...prev.grid,
          [dateStr]: { ...(prev.grid[dateStr] || {}), [studentId]: prevStatus },
        },
      }));
      notify(err.message);
    }
  }

  async function handleQuickSavePayment(studentId) {
    const edit = payEdits[studentId];
    if (!edit || !edit.amount || Number(edit.amount) <= 0) {
      return notify('To‘lov summasini kiriting');
    }
    try {
      await apiRequest('/finance/payments/quick-save', {
        method: 'POST',
        body: JSON.stringify({
          student_id: studentId,
          group_id: selectedGroupId,
          amount: Number(edit.amount),
          paid_date: edit.paid_date,
          auto_notify: autoNotify,
        }),
      });
      notify('To‘lov saqlandi va tasdiqlandi!');
      await loadMonthlyPayments(selectedGroupId, payMonth);
      await loadLiveData(actualRole);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleRequestPayments() {
    if (selectedDebtors.length === 0) return notify('Avval qarzdorlarni belgilang');
    try {
      const res = await apiRequest('/finance/payments/request', {
        method: 'POST',
        body: JSON.stringify({ student_ids: selectedDebtors, group_id: selectedGroupId }),
      });
      notify(`Telegram orqali ${res.sentCount} ta ota-onaga to‘lov eslatmasi yuborildi!`);
      setSelectedDebtors([]);
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleCreateTest(e) {
    e.preventDefault();
    if (!testForm.title.trim() || !testForm.answer_key.trim()) return;
    try {
      await apiRequest('/tests', { method: 'POST', body: JSON.stringify(testForm) });
      setTestForm({
        title: '',
        answer_key: '',
        starts_at: getTashkentDateTimeLocal(),
        ends_at: getTashkentDateTimeLocal(2 * 3600 * 1000),
      });
      notify('Onlayn test yaratildi va bot/kanalga e’lon qilindi!');
      await loadTestsAndBoard();
    } catch (err) {
      notify(err.message);
    }
  }

  async function handleViewReport(testId) {
    try {
      const res = await apiRequest(`/tests/${testId}/submissions`);
      const subs = res.submissions || [];
      setActiveReport({ testId, totalParticipants: subs.length, submissions: subs });
    } catch (err) {
      notify(err.message);
    }
  }

  async function handlePublishTest(testId) {
    setPublishingId(testId);
    try {
      const res = await apiRequest(`/tests/${testId}/publish`, { method: 'POST' });
      if (res.alreadyPublished) {
        notify('Bu test natijalari allaqachon kanalga yuborilgan.');
      } else {
        notify(`PDF hisobot va Top-10 kanalga yuborildi (${res.totalSubmissions} ta qatnashchi)!`);
      }
      await loadTestsAndBoard();
    } catch (err) {
      notify(err.message);
    } finally {
      setPublishingId(null);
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

  if (!actualRole && !inTelegram) {
    return (
      <PortalLogin
        value={passwordInput}
        error={loginError}
        loading={loginLoading}
        onChange={setPasswordInput}
        onSubmit={handleAdminLogin}
      />
    );
  }

  if (actualRole === 'admin' || actualRole === 'teacher') {
    return (
      <PortalApp
        role={actualRole}
        initialPage={actualRole === 'admin' ? 'dashboard' : 'students'}
        onLogout={handleLogout}
      />
    );
  }

  const filteredStudents = students.filter(
    (s) => s.full_name.toLowerCase().includes(search.toLowerCase()) || String(s.student_code).includes(search)
  );
  const daysArray = Array.from({ length: attGridData.daysInMonth || 31 }, (_, i) => i + 1);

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
              <CalendarCheck size={16} /> Davomat (Hisobot)
            </button>
            <button className={`nav-tab ${tab === 'payments' ? 'active' : ''}`} onClick={() => setTab('payments')}>
              <CreditCard size={16} /> To‘lovlar
            </button>
            <button className={`nav-tab ${tab === 'tests' ? 'active' : ''}`} onClick={() => setTab('tests')}>
              <Trophy size={16} /> Onlayn Testlar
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
            {filteredStudents.map((s) => {
              const linkedCount = (s.contacts || []).filter((c) => c.telegram_chat_id).length;
              return (
                <div className="list-item" key={s.id}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {s.full_name} <span className="badge badge-gold">ID: {s.student_code}</span>{' '}
                      <span className={`badge ${linkedCount > 0 ? 'badge-green' : 'badge-amber'}`}>
                        {linkedCount > 0 ? `📱 Botga ulangan (${linkedCount})` : '⏳ Botga ulanmagan'}
                      </span>
                    </div>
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
              );
            })}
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
                  <input className="input" type="number" placeholder="Kurs narxi (so‘m)" value={groupForm.monthly_fee} onChange={(e) => setGroupForm({ ...groupForm, monthly_fee: e.target.value })} />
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
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input type="month" className="input" style={{ width: 155 }} value={attMonth} onChange={(e) => setAttMonth(e.target.value)} />
              <select className="select" style={{ width: 200 }} value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)}>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 12 }}>
              <span className="badge badge-green">+ Keldi</span>
              <span className="badge badge-red">- Kelmadi</span>
              <span className="badge badge-amber">S Sababli</span>
              <span className="badge" style={{ background: 'rgba(255,255,255,0.06)' }}>? Belgilanmagan</span>
            </div>
          </div>

          <div className="grid-table-wrap">
            <table className="att-table">
              <thead>
                <tr>
                  <th className="att-sticky">№ · O‘quvchi</th>
                  {daysArray.map((d) => <th key={d}>{d}</th>)}
                </tr>
              </thead>
              <tbody>
                {(attGridData.students || []).map((s, idx) => (
                  <tr key={s.id}>
                    <td className="att-sticky">
                      <div style={{ fontWeight: 600 }}>{idx + 1}. {s.full_name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>ID: {s.student_code} · Sikl: {s.attended_cycle}/13</div>
                    </td>
                    {daysArray.map((d) => {
                      const dateStr = `${attMonth}-${String(d).padStart(2, '0')}`;
                      const st = attGridData.grid?.[dateStr]?.[s.id];
                      const cls = st || 'empty';
                      const symbol = st === 'keldi' ? '+' : st === 'kelmadi' ? '-' : st === 'sababli' ? 'S' : '?';
                      return (
                        <td key={d}>
                          <button className={`att-cell ${cls}`} onClick={() => toggleDayAttendance(s.id, d)} title={`${dateStr} — bosib o‘zgartiring`}>
                            {symbol}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. TO'LOVLAR */}
      {tab === 'payments' && (role === 'admin' || role === 'teacher') && (
        <div className="card">
          <div className="card-header">
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <input type="month" className="input" style={{ width: 155 }} value={payMonth} onChange={(e) => setPayMonth(e.target.value)} />
              <select className="select" style={{ width: 190 }} value={selectedGroupId} onChange={(e) => setSelectedGroupId(e.target.value)}>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
              <span className="badge badge-green" style={{ fontSize: 13, padding: '6px 12px' }}>
                JAMI: {fmt(payData.total)} so‘m
              </span>
              <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}>
                <input type="checkbox" checked={autoNotify} onChange={(e) => setAutoNotify(e.target.checked)} />
                Avto-eslatma
              </label>
              <button className="btn btn-primary btn-sm" onClick={handleRequestPayments} disabled={selectedDebtors.length === 0}>
                <Send size={13} /> To‘lov so‘rash ({selectedDebtors.length})
              </button>
            </div>
          </div>

          <div className="grid-table-wrap">
            <table className="pay-table">
              <thead>
                <tr>
                  <th>№</th>
                  <th></th>
                  <th>O‘quvchi</th>
                  <th>Aloqa</th>
                  <th>Summa (so‘m)</th>
                  <th>To‘langan sana</th>
                  <th>Amal</th>
                </tr>
              </thead>
              <tbody>
                {(payData.rows || []).map((r, idx) => {
                  const isUnpaid = Number(r.amount) <= 0;
                  const edit = payEdits[r.student_id] || { amount: '', paid_date: '' };
                  const isChecked = selectedDebtors.includes(r.student_id);
                  return (
                    <tr key={r.student_id} className={isUnpaid ? 'pay-row-unpaid' : ''}>
                      <td>{idx + 1}</td>
                      <td>
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) setSelectedDebtors((p) => [...p, r.student_id]);
                            else setSelectedDebtors((p) => p.filter((x) => x !== r.student_id));
                          }}
                        />
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{r.full_name}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>ID: {r.student_code}</div>
                      </td>
                      <td>{r.contact}</td>
                      <td>
                        <input
                          type="number"
                          className="input"
                          style={{ width: 120, padding: '6px 8px' }}
                          value={edit.amount}
                          onChange={(e) => setPayEdits((p) => ({ ...p, [r.student_id]: { ...edit, amount: e.target.value } }))}
                        />
                      </td>
                      <td>
                        <input
                          type="date"
                          className="input"
                          style={{ width: 135, padding: '6px 8px' }}
                          value={edit.paid_date}
                          onChange={(e) => setPayEdits((p) => ({ ...p, [r.student_id]: { ...edit, paid_date: e.target.value } }))}
                        />
                      </td>
                      <td>
                        {role === 'admin' && (
                          <button className="btn btn-gold btn-sm" onClick={() => handleQuickSavePayment(r.student_id)}>
                            <Save size={13} /> Saqlash
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 5. ONLAYN TESTLAR & OYLIK REYTING */}
      {tab === 'tests' && (role === 'admin' || role === 'teacher') && (
        <>
          <div className="card">
            <div className="card-header"><div className="card-title">Yangi onlayn test e’lon qilish</div></div>
            <form onSubmit={handleCreateTest}>
              <div className="form-grid">
                <input className="input" placeholder="Test nomi (masalan: Dekabr 1-hafta)" value={testForm.title} onChange={(e) => setTestForm({ ...testForm, title: e.target.value })} />
                <input className="input" placeholder="To‘g‘ri javoblar (masalan: ABCDABCD)" value={testForm.answer_key} onChange={(e) => setTestForm({ ...testForm, answer_key: e.target.value })} />
                <input className="input" type="datetime-local" value={testForm.starts_at} onChange={(e) => setTestForm({ ...testForm, starts_at: e.target.value })} />
                <input className="input" type="datetime-local" value={testForm.ends_at} onChange={(e) => setTestForm({ ...testForm, ends_at: e.target.value })} />
              </div>
              <button className="btn btn-gold" type="submit"><Send size={15} /> Testni boshlash (Kanal va Botga boradi)</button>
            </form>
          </div>

          <div className="card">
            <div className="card-header"><div className="card-title">Testlar va hisobotlar</div></div>
            {tests.map((t) => {
              const subCount = t.submission_count ?? t.test_submissions?.[0]?.count ?? 0;
              return (
                <div className="list-item" key={t.id}>
                  <div>
                    <div style={{ fontWeight: 600 }}>
                      {t.title}{' '}
                      {t.test_code && <span className="badge badge-gold">Kod: #{t.test_code}</span>}{' '}
                      <span className={`badge ${t.results_published ? 'badge-blue' : 'badge-green'}`}>
                        {t.results_published ? 'E’lon qilingan' : 'Faol'}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {t.question_count} ta savol · Qatnashdi: {subCount} ta
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => handleViewReport(t.id)}>Hisobot</button>
                    {role === 'admin' && !t.results_published && (
                      <button
                        className="btn btn-gold btn-sm"
                        onClick={() => handlePublishTest(t.id)}
                        disabled={publishingId === t.id}
                      >
                        <Send size={13} /> {publishingId === t.id ? 'Yuborilmoqda...' : 'PDF & Top-10 Kanalga'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {activeReport && (
            <div className="card" style={{ borderColor: 'var(--border-gold)' }}>
              <div className="card-header">
                <div className="card-title">Test hisoboti (Jami: {activeReport.totalParticipants} ta)</div>
              </div>
              {activeReport.submissions.map((sub, i) => (
                <div className="list-item" key={sub.id}>
                  <span>{i + 1}. {sub.student_name}</span>
                  <span className="badge badge-gold">{sub.correct_count} ball ({sub.duration_seconds || 0}s)</span>
                </div>
              ))}
            </div>
          )}

          <div className="card">
            <div className="card-header"><div className="card-title">Oylik Umumiy Reyting (Test + Referal +20 ball)</div></div>
            {leaderboard.map((u, i) => (
              <div className="list-item" key={u.telegram_id}>
                <div>
                  <div style={{ fontWeight: 600 }}>{i + 1}. {u.full_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>Test: {u.test_points} · Referal ({u.referral_count} ta): +{u.bonus_points}</div>
                </div>
                <span className="badge badge-gold">{u.total_points} ball</span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* 6. LMS VA OTA-ONA / O'QUVCHI */}
      {(tab === 'lms' || (role !== 'admin' && role !== 'teacher')) && (
        <>
          {(role === 'parent' || role === 'student') && (
            <div className="card">
              <div className="card-header"><div className="card-title">Keldi-ketdi tarixi</div></div>
              {myAttendance.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Davomat ma’lumotlari dars belgilangandan so‘ng ko‘rinadi.</div>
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
