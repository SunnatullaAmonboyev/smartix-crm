import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Archive,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Ellipsis,
  Folder,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiRequest } from './api';
import './PortalApp.css';

const EMPTY_STUDENT = {
  full_name: '',
  phone: '',
  birth_date: '',
  notes: '',
  group_ids: [],
  father: '',
  mother: '',
};

const EMPTY_TRANSACTION = {
  type: 'expense',
  scope: 'center',
  category: '',
  amount: '',
  payment_method: 'cash',
  description: '',
  transaction_date: '',
};

const today = () =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tashkent' }).format(new Date());

const monthOf = (date) => date.slice(0, 7);
const formatDate = (date) =>
  date
    ? new Date(`${date}T00:00:00`).toLocaleDateString('uz-UZ', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '—';
const money = (value) => Number(value || 0).toLocaleString('uz-UZ');

function getStudentGroupIds(student) {
  return (student.enrollments || [])
    .filter((enrollment) => enrollment.status === 'active')
    .map((enrollment) => enrollment.group_id);
}

function getStudentContacts(student) {
  return student.student_contacts || [];
}

function normalizePhone(phone) {
  return String(phone || '').replace(/\D/g, '');
}

export function PortalLogin({ value, error, loading, onChange, onSubmit }) {
  return (
    <main className="portal-login-page">
      <section className="portal-login-card">
        <div className="portal-login-form">
          <div className="portal-brand portal-login-brand">
            <span className="portal-brand-mark">S</span>
            <span>Smartix</span>
          </div>
          <p className="portal-eyebrow">O‘QUV MARKAZI BOSHQARUVI</p>
          <h1>Tizimga kirish</h1>
          <p className="portal-login-subtitle">Davom etish uchun administrator parolini kiriting.</p>
          <form onSubmit={onSubmit}>
            <label className="portal-label" htmlFor="admin-password">Parol</label>
            <input
              id="admin-password"
              className="portal-input"
              type="password"
              placeholder="Parolni kiriting"
              autoComplete="current-password"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              autoFocus
            />
            {error && <p className="portal-form-error" role="alert">{error}</p>}
            <button className="portal-button portal-button-primary portal-login-submit" type="submit" disabled={loading}>
              {loading ? 'Tekshirilmoqda…' : 'Kirish'}
            </button>
          </form>
          <p className="portal-login-footnote">Xavfsiz kirish · Smartix CRM</p>
        </div>
        <div className="portal-login-art" aria-hidden="true">
          <div className="portal-art-orbit portal-art-orbit-one" />
          <div className="portal-art-orbit portal-art-orbit-two" />
          <div className="portal-art-card">
            <div className="portal-art-card-top"><span /><span /><span /></div>
            <div className="portal-art-card-icon"><GraduationCap size={34} /></div>
            <div className="portal-art-line portal-art-line-wide" />
            <div className="portal-art-line" />
            <div className="portal-art-bars"><i /><i /><i /><i /><i /><i /></div>
          </div>
          <h2>Ta’lim jarayonini<br />bir joydan boshqaring</h2>
          <p>O‘quvchilar, guruhlar va davomat — yagona boshqaruv panelida.</p>
        </div>
      </section>
      <p className="portal-login-terms">Smartix CRM · O‘quv markazingiz uchun boshqaruv paneli</p>
    </main>
  );
}

export default function PortalApp({ role, initialPage = 'students', onLogout }) {
  const isAdmin = role === 'admin';
  const [page, setPage] = useState(initialPage);
  const [groupTab, setGroupTab] = useState('attendance');
  const [students, setStudents] = useState([]);
  const [groups, setGroups] = useState([]);
  const [teachers, setTeachers] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [studentStatusFilter, setStudentStatusFilter] = useState('active');
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [month, setMonth] = useState(monthOf(today()));
  const [lessonDate, setLessonDate] = useState(today());
  const [modal, setModal] = useState('');
  const [editingStudent, setEditingStudent] = useState(null);
  const [editingGroup, setEditingGroup] = useState(null);
  const [editingTeacher, setEditingTeacher] = useState(null);
  const [createdStudent, setCreatedStudent] = useState(null);
  const [dashboardMonth, setDashboardMonth] = useState(monthOf(today()));
  const [dashboardStats, setDashboardStats] = useState(null);
  const [dashboardError, setDashboardError] = useState({ month: '', message: '' });
  const [studentForm, setStudentForm] = useState(EMPTY_STUDENT);
  const [groupForm, setGroupForm] = useState({ name: '', subject_id: '', teacher_id: '', monthly_fee: '' });
  const [teacherForm, setTeacherForm] = useState({ full_name: '', telegram_id: '', phone: '' });
  const [transactionForm, setTransactionForm] = useState({
    ...EMPTY_TRANSACTION,
    transaction_date: today(),
  });
  const [attendance, setAttendance] = useState({ daysInMonth: 31, students: [], grid: {} });
  const [attendanceDrafts, setAttendanceDrafts] = useState({});
  const [paymentRows, setPaymentRows] = useState([]);
  const [paymentDrafts, setPaymentDrafts] = useState({});
  const [existingStudentIds, setExistingStudentIds] = useState([]);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const selectedGroup = groups.find((group) => group.id === selectedGroupId);
  const groupStudents = useMemo(
    () => students.filter((student) => getStudentGroupIds(student).includes(selectedGroupId)),
    [students, selectedGroupId],
  );

  const fetchData = useCallback(async () => {
    const requests = [
      apiRequest('/crm/students'),
      apiRequest('/crm/groups'),
      apiRequest('/crm/subjects'),
    ];
    if (isAdmin) requests.push(apiRequest('/crm/teachers'));
    return Promise.all(requests);
  }, [isAdmin]);

  const applyData = useCallback((responses) => {
    const nextStudents = responses[0].students || [];
    const nextGroups = responses[1].groups || [];
    setError('');
    setStudents(nextStudents);
    setGroups(nextGroups);
    setSubjects(responses[2].subjects || []);
    if (isAdmin) setTeachers((responses[3].teachers || []).filter((teacher) => teacher.role === 'teacher'));
    setSelectedGroupId((current) =>
      nextGroups.some((group) => group.id === current) ? current : (nextGroups[0]?.id || ''),
    );
    setGroupForm((current) => ({
      ...current,
      subject_id: current.subject_id || responses[2].subjects?.[0]?.id || '',
    }));
  }, [isAdmin]);

  const loadData = useCallback(async (showLoader = false) => {
    if (showLoader) setLoading(true);
    try {
      applyData(await fetchData());
    } catch (requestError) {
      setError(requestError.message || 'Ma’lumotlarni yuklashda xatolik');
    } finally {
      setLoading(false);
    }
  }, [applyData, fetchData]);

  useEffect(() => {
    let active = true;
    async function loadInitialData() {
      try {
        const responses = await fetchData();
        if (active) applyData(responses);
      } catch (requestError) {
        if (active) setError(requestError.message || 'Ma’lumotlarni yuklashda xatolik');
      } finally {
        if (active) setLoading(false);
      }
    }

    loadInitialData();
    return () => {
      active = false;
    };
  }, [applyData, fetchData]);

  useEffect(() => {
    if (!isAdmin || page !== 'dashboard') return undefined;
    let active = true;
    async function loadDashboard() {
      try {
        const result = await apiRequest(`/finance/dashboard?month=${dashboardMonth}`);
        if (active) {
          setDashboardStats(result);
          setDashboardError({ month: '', message: '' });
        }
      } catch (requestError) {
        if (active) {
          setDashboardError({
            month: dashboardMonth,
            message: requestError.message || 'Bosh menyu ma’lumotlarini yuklab bo‘lmadi',
          });
        }
      }
    }

    loadDashboard();
    return () => {
      active = false;
    };
  }, [dashboardMonth, isAdmin, page]);

  useEffect(() => {
    if (!selectedGroupId || !['group-detail', 'reports'].includes(page)) return;
    let active = true;
    const activeTab = page === 'reports' ? 'attendance' : groupTab;
    if (activeTab === 'attendance') {
      apiRequest(`/attendance/month?group_id=${selectedGroupId}&month=${month}`)
        .then((result) => {
          if (!active) return;
          setAttendance(result);
          const dateStatus = result.grid?.[lessonDate] || {};
          const dateNotes = result.notes?.[lessonDate] || {};
          setAttendanceDrafts((current) => {
            const next = { ...current };
            for (const student of result.students || []) {
              next[student.id] = {
                status: dateStatus[student.id] || '',
                note: dateNotes[student.id] || '',
              };
            }
            return next;
          });
        })
        .catch((requestError) => {
          if (active) setError(requestError.message);
        });
    }
    if (activeTab === 'payments') {
      apiRequest(`/finance/monthly-payments?group_id=${selectedGroupId}&month=${month}`)
        .then((result) => {
          if (!active) return;
          const rows = result.rows || [];
          setPaymentRows(rows);
          setPaymentDrafts(Object.fromEntries(rows.map((row) => [row.student_id, {
            amount: String(row.amount || selectedGroup?.monthly_fee || ''),
            paid_date: row.paid_date || today(),
          }])));
        })
        .catch((requestError) => {
          if (active) setError(requestError.message);
        });
    }
    return () => {
      active = false;
    };
  }, [page, groupTab, selectedGroupId, month, lessonDate, selectedGroup?.monthly_fee]);

  function showNotice(message, isError = false) {
    setNotice(message);
    setError(isError ? message : '');
    window.setTimeout(() => setNotice(''), 4000);
  }

  function openStudentModal(student = null) {
    setEditingStudent(student);
    const contacts = getStudentContacts(student || {});
    setStudentForm(student ? {
      full_name: student.full_name || '',
      phone: student.phone || '',
      birth_date: student.birth_date || '',
      notes: student.notes || '',
      group_ids: getStudentGroupIds(student),
      father: contacts.find((contact) => contact.relation === 'father')?.phone || '',
      mother: contacts.find((contact) => contact.relation === 'mother')?.phone || '',
    } : { ...EMPTY_STUDENT, group_ids: selectedGroupId ? [selectedGroupId] : [] });
    setModal('student');
  }

  async function saveStudent(event) {
    event.preventDefault();
    if (!studentForm.full_name.trim()) return showNotice('Ism-familiyani kiriting', true);
    setBusy(true);
    try {
      const contacts = [
        studentForm.father && { relation: 'father', phone: normalizePhone(studentForm.father) },
        studentForm.mother && { relation: 'mother', phone: normalizePhone(studentForm.mother) },
      ].filter(Boolean);
      let student = editingStudent;
      if (editingStudent) {
        const response = await apiRequest(`/crm/students/${editingStudent.id}`, {
          method: 'PUT',
          body: JSON.stringify(studentForm),
        });
        student = response.student || editingStudent;
        for (const contact of contacts) {
          await apiRequest(`/crm/students/${editingStudent.id}/contacts`, {
            method: 'POST',
            body: JSON.stringify(contact),
          });
        }
        const desiredContactPhones = new Set(contacts.map((contact) => contact.phone));
        const previousManagedContacts = getStudentContacts(editingStudent).filter(
          (contact) => ['father', 'mother'].includes(contact.relation),
        );
        for (const contact of previousManagedContacts) {
          if (!desiredContactPhones.has(contact.phone)) {
            await apiRequest(`/crm/students/${editingStudent.id}/contacts/${contact.id}`, {
              method: 'DELETE',
            });
          }
        }
        const previousGroupIds = getStudentGroupIds(editingStudent);
        for (const groupId of studentForm.group_ids.filter((id) => !previousGroupIds.includes(id))) {
          await apiRequest(`/crm/groups/${groupId}/students`, {
            method: 'POST',
            body: JSON.stringify({ student_ids: [editingStudent.id] }),
          });
        }
        for (const groupId of previousGroupIds.filter((id) => !studentForm.group_ids.includes(id))) {
          await apiRequest(`/crm/groups/${groupId}/students/${editingStudent.id}`, { method: 'DELETE' });
        }
      } else {
        const response = await apiRequest('/crm/students', {
          method: 'POST',
          body: JSON.stringify({
            ...studentForm,
            group_ids: studentForm.group_ids,
            contacts,
          }),
        });
        student = response.student;
      }
      setModal('');
      setEditingStudent(null);
      setStudentForm(EMPTY_STUDENT);
      await loadData();
      if (!editingStudent && student) {
        setCreatedStudent(student);
        setModal('created');
      } else {
        showNotice('O‘quvchi ma’lumotlari saqlandi');
      }
    } catch (requestError) {
      showNotice(requestError.message || 'O‘quvchini qo‘shib bo‘lmadi', true);
    } finally {
      setBusy(false);
    }
  }

  async function saveGroup(event) {
    event.preventDefault();
    if (!groupForm.name.trim() || !groupForm.subject_id) return showNotice('Guruh nomi va fanini kiriting', true);
    setBusy(true);
    try {
      const endpoint = editingGroup ? `/crm/groups/${editingGroup.id}` : '/crm/groups';
      await apiRequest(endpoint, {
        method: editingGroup ? 'PUT' : 'POST',
        body: JSON.stringify({ ...groupForm, monthly_fee: Number(groupForm.monthly_fee || 0) }),
      });
      setModal('');
      setEditingGroup(null);
      setGroupForm({ name: '', subject_id: subjects[0]?.id || '', teacher_id: '', monthly_fee: '' });
      await loadData();
      showNotice(editingGroup ? 'Guruh ma’lumoti yangilandi' : 'Guruh yaratildi');
    } catch (requestError) {
      showNotice(requestError.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function saveTeacher(event) {
    event.preventDefault();
    if (!teacherForm.full_name.trim() || (!editingTeacher && !teacherForm.telegram_id)) {
      return showNotice('Ism-familiya va Telegram ID majburiy', true);
    }
    setBusy(true);
    try {
      const endpoint = editingTeacher ? `/crm/teachers/${editingTeacher.id}` : '/crm/teachers';
      await apiRequest(endpoint, {
        method: editingTeacher ? 'PUT' : 'POST',
        body: JSON.stringify(teacherForm),
      });
      setModal('');
      setEditingTeacher(null);
      setTeacherForm({ full_name: '', telegram_id: '', phone: '' });
      await loadData();
      showNotice(editingTeacher ? 'O‘qituvchi yangilandi' : 'O‘qituvchi qo‘shildi');
    } catch (requestError) {
      showNotice(requestError.message, true);
    } finally {
      setBusy(false);
    }
  }

  function openTransactionModal(type) {
    setTransactionForm({
      ...EMPTY_TRANSACTION,
      type,
      transaction_date: today(),
    });
    setModal('transaction');
  }

  async function saveTransaction(event) {
    event.preventDefault();
    const category = transactionForm.category.trim();
    const amount = Number(transactionForm.amount);
    if (!category || !Number.isFinite(amount) || amount <= 0) {
      return showNotice('Kategoriya va to‘g‘ri summani kiriting', true);
    }

    setBusy(true);
    try {
      await apiRequest('/finance/transactions', {
        method: 'POST',
        body: JSON.stringify({
          ...transactionForm,
          category,
          amount,
          scope: 'center',
        }),
      });
      setModal('');
      setTransactionForm({ ...EMPTY_TRANSACTION, transaction_date: today() });
      showNotice('Moliyaviy amaliyot saqlandi');

      try {
        const result = await apiRequest(`/finance/dashboard?month=${dashboardMonth}`);
        setDashboardStats(result);
        setDashboardError({ month: '', message: '' });
      } catch (refreshError) {
        setDashboardError({
          month: dashboardMonth,
          message: `Amaliyot saqlandi, lekin statistika yangilanmadi: ${refreshError.message}`,
        });
      }
    } catch (requestError) {
      showNotice(requestError.message || 'Moliyaviy amaliyotni saqlab bo‘lmadi', true);
    } finally {
      setBusy(false);
    }
  }

  async function deleteTeacher(teacher) {
    if (!window.confirm(`${teacher.full_name} o‘qituvchini tizimdan chiqarasizmi?`)) return;
    try {
      await apiRequest(`/crm/teachers/${teacher.id}`, { method: 'DELETE' });
      await loadData();
      showNotice('O‘qituvchi tizimdan chiqarildi');
    } catch (requestError) {
      showNotice(requestError.message, true);
    }
  }

  async function archiveGroup(group) {
    if (!window.confirm(`“${group.name}” guruhini arxivlaysizmi?`)) return;
    try {
      await apiRequest(`/crm/groups/${group.id}`, { method: 'DELETE' });
      await loadData();
      setPage('groups');
      showNotice('Guruh arxivlandi');
    } catch (requestError) {
      showNotice(requestError.message, true);
    }
  }

  async function saveAttendance(studentId) {
    const draft = attendanceDrafts[studentId];
    if (!draft?.status) return showNotice('Davomat holatini tanlang', true);
    setBusy(true);
    try {
      const result = await apiRequest('/attendance/mark', {
        method: 'POST',
        body: JSON.stringify({
          group_id: selectedGroupId,
          lesson_date: lessonDate,
          records: [{ student_id: studentId, status: draft.status, note: draft.note }],
          send_notify: true,
        }),
      });
      const updatedAttendance = await apiRequest(`/attendance/month?group_id=${selectedGroupId}&month=${month}`);
      setAttendance(updatedAttendance);
      await loadData();
      const notifications = result.notifications;
      if (notifications?.failed) {
        showNotice(`Davomat saqlandi, lekin ${notifications.failed} ta Telegram xabari yetkazilmadi.`, true);
      } else if (!notifications?.attempted) {
        showNotice(notifications?.enabled === false
          ? 'Davomat saqlandi, ammo Telegram xabarnomasi hozir ishlamayapti.'
          : 'Davomat saqlandi. Telegramga ulangan kontakt topilmadi.');
      } else {
        showNotice('Davomat saqlandi va bog‘langan Telegram kontaktlariga yuborildi');
      }
    } catch (requestError) {
      showNotice(requestError.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function savePayment(studentId) {
    const draft = paymentDrafts[studentId];
    if (!draft?.amount || Number(draft.amount) <= 0) return showNotice('To‘lov summasini tekshiring', true);
    setBusy(true);
    try {
      const paymentResult = await apiRequest('/finance/payments/quick-save', {
        method: 'POST',
        body: JSON.stringify({
          student_id: studentId,
          group_id: selectedGroupId,
          amount: Number(draft.amount),
          paid_date: draft.paid_date,
        }),
      });
      const monthlyResult = await apiRequest(`/finance/monthly-payments?group_id=${selectedGroupId}&month=${month}`);
      setPaymentRows(monthlyResult.rows || []);
      setPaymentDrafts(Object.fromEntries((monthlyResult.rows || []).map((row) => [row.student_id, {
        amount: String(row.amount || selectedGroup?.monthly_fee || ''),
        paid_date: row.paid_date || today(),
      }])));
      const notifications = paymentResult.notifications;
      if (notifications?.failed) {
        showNotice(`To‘lov saqlandi, lekin ${notifications.failed} ta Telegram xabari yuborilmadi.`, true);
      } else if (notifications?.enabled === false) {
        showNotice('To‘lov saqlandi, ammo Telegram xabarnomasi hozir ishlamayapti.');
      } else if (!notifications?.attempted) {
        showNotice('To‘lov saqlandi. Telegramga ulangan kontakt topilmadi.');
      } else {
        showNotice('To‘lov saqlandi va Telegram xabari yuborildi');
      }
    } catch (requestError) {
      showNotice(requestError.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function addExistingStudents(event) {
    event.preventDefault();
    if (!existingStudentIds.length) return showNotice('Kamida bitta o‘quvchini tanlang', true);
    setBusy(true);
    try {
      await apiRequest(`/crm/groups/${selectedGroupId}/students`, {
        method: 'POST',
        body: JSON.stringify({ student_ids: existingStudentIds }),
      });
      setModal('');
      setExistingStudentIds([]);
      await loadData();
      showNotice('O‘quvchilar guruhga qo‘shildi');
    } catch (requestError) {
      showNotice(requestError.message || 'O‘quvchilarni guruhga qo‘shib bo‘lmadi', true);
    } finally {
      setBusy(false);
    }
  }

  async function removeStudentFromGroup(student) {
    if (!window.confirm(`${student.full_name} o‘quvchini guruhdan chiqarasizmi?`)) return;
    try {
      await apiRequest(`/crm/groups/${selectedGroupId}/students/${student.id}`, { method: 'DELETE' });
      await loadData();
      showNotice('O‘quvchi guruhdan chiqarildi');
    } catch (requestError) {
      showNotice(requestError.message, true);
    }
  }

  const filteredStudents = students.filter((student) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || [
      student.full_name,
      student.student_code,
      student.phone,
    ].some((value) => String(value || '').toLowerCase().includes(query));
    const matchesGroup = !groupFilter
      || (groupFilter === '__none' ? getStudentGroupIds(student).length === 0 : getStudentGroupIds(student).includes(groupFilter));
    const matchesStatus = !isAdmin
      || studentStatusFilter === 'all'
      || (student.status || 'active') === studentStatusFilter;
    return matchesSearch && matchesGroup && matchesStatus;
  });
  const filteredGroups = groups.filter((group) =>
    group.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  const unassignedStudents = students.filter(
    (student) => student.status === 'active' && !getStudentGroupIds(student).includes(selectedGroupId),
  );
  const days = Array.from({ length: attendance.daysInMonth || 31 }, (_, index) => index + 1);
  const activeAttendanceStudents = attendance.students || groupStudents;

  const navigation = [
    ...(isAdmin ? [{ id: 'dashboard', label: 'Bosh menyu', icon: LayoutDashboard }] : []),
    { id: 'students', label: 'O‘quvchilar', icon: Users },
    { id: 'groups', label: 'Guruhlar', icon: Folder },
    { id: 'reports', label: 'Hisobotlar', icon: CalendarDays },
    ...(isAdmin ? [{ id: 'teachers', label: 'O‘qituvchilar', icon: GraduationCap }] : []),
  ];

  function goTo(nextPage) {
    setPage(nextPage);
    setSearch('');
    setMobileMenuOpen(false);
  }

  return (
    <div className="portal-layout">
      <aside className={`portal-sidebar ${mobileMenuOpen ? 'portal-sidebar-open' : ''}`}>
        <div className="portal-brand">
          <span className="portal-brand-mark">S</span>
          <span><strong>Smartix</strong><small>Ta’limni boshqarish</small></span>
          <button className="portal-icon-button portal-mobile-close" aria-label="Menyuni yopish" onClick={() => setMobileMenuOpen(false)}><X size={18} /></button>
        </div>
        <div className="portal-nav-caption">ASOSIY</div>
        <nav className="portal-navigation">
          {navigation.map(({ id, label, icon: Icon }) => (
            <button key={id} className={`portal-nav-item ${page === id || (id === 'groups' && page === 'group-detail') ? 'active' : ''}`} onClick={() => goTo(id)}>
              <Icon size={18} strokeWidth={1.8} /><span>{label}</span>
            </button>
          ))}
        </nav>
        <div className="portal-sidebar-bottom">
          <div className="portal-user-card">
            <span className="portal-avatar">{role === 'admin' ? 'A' : 'O‘'}</span>
            <span><strong>{role === 'admin' ? 'Administrator' : 'O‘qituvchi'}</strong><small>{role === 'admin' ? 'Boshqaruv' : 'O‘qituvchi kabineti'}</small></span>
            <button className="portal-icon-button" aria-label="Chiqish" onClick={onLogout}><LogOut size={17} /></button>
          </div>
        </div>
      </aside>

      {mobileMenuOpen && (
        <button
          className="portal-mobile-backdrop"
          aria-label="Menyuni yopish"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <main className="portal-main">
        <header className="portal-header">
          <button className="portal-icon-button portal-menu-toggle" aria-label="Menyuni ochish" onClick={() => setMobileMenuOpen(true)}><LayoutDashboard size={19} /></button>
          <div className="portal-breadcrumb">
            {page === 'group-detail' ? (
              <>
                <button onClick={() => goTo('groups')}><ArrowLeft size={16} /> Orqaga</button>
                <span className="portal-breadcrumb-separator">/</span><span>Guruhlar</span>
                <ChevronRight size={14} /><strong>Tafsilotlar</strong>
              </>
            ) : <span>{navigation.find((item) => item.id === page)?.label || 'Boshqaruv'}</span>}
          </div>
          <span className="portal-header-role">{role === 'admin' ? 'Administrator' : 'O‘qituvchi'}</span>
        </header>

        <section className="portal-content">
          {notice && <div className={`portal-toast ${error ? 'portal-toast-error' : ''}`} role="status">{notice}</div>}
          {error && !notice && <div className="portal-inline-error" role="alert">{error}</div>}
          {loading ? <div className="portal-loading"><span className="portal-spinner" /> Ma’lumotlar yuklanmoqda…</div> : (
            <>
              {page === 'students' && (
                <>
                  <PageToolbar
                    search={search}
                    onSearch={setSearch}
                    placeholder="O‘quvchini qidiring..."
                    action={isAdmin || role === 'teacher' ? <button className="portal-button portal-button-primary" onClick={() => openStudentModal()}><Plus size={17} /> Talaba qo‘shish</button> : null}
                  >
                    <select className="portal-select portal-group-filter" value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)}>
                      <option value="">Barcha guruhlar</option>
                      <option value="__none">Guruhsiz</option>
                      {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
                    </select>
                    {isAdmin && <select className="portal-select portal-group-filter" value={studentStatusFilter} onChange={(event) => setStudentStatusFilter(event.target.value)} aria-label="O‘quvchi holati">
                      <option value="active">Faol o‘quvchilar</option>
                      <option value="paused">Arxivlanganlar</option>
                      <option value="graduated">Bitirganlar</option>
                      <option value="all">Barchasi</option>
                    </select>}
                  </PageToolbar>
                  <div className="portal-table-card">
                    <div className="portal-table-scroll">
                      <table className="portal-table">
                        <thead><tr><th>№</th><th>Ism-familiya</th><th>Aloqa</th><th>Tug‘ilgan sana</th><th>Guruh</th><th>Holati</th><th>Izoh</th><th className="portal-actions-heading">Amallar</th></tr></thead>
                        <tbody>
                          {filteredStudents.map((student, index) => (
                            <tr key={student.id}>
                              <td className="portal-muted">{index + 1}</td>
                              <td><div className="portal-student-cell"><span className="portal-avatar portal-avatar-small">{student.full_name?.slice(0, 1)?.toUpperCase() || 'O'}</span><span><button className="portal-link-button" onClick={() => openStudentModal(student)}>{student.full_name}</button><small>ID: {student.student_code}</small></span></div></td>
                              <td>{student.phone || getStudentContacts(student)[0]?.phone || '—'}</td>
                              <td>{student.birth_date ? formatDate(student.birth_date) : '—'}</td>
                              <td>{getStudentGroupIds(student).map((id) => groups.find((group) => group.id === id)?.name).filter(Boolean).join(', ') || '—'}</td>
                              <td><span className={`portal-status-badge portal-student-${student.status || 'active'}`}>{student.status === 'paused' ? 'Arxivlangan' : student.status === 'graduated' ? 'Bitirgan' : 'Faol'}</span></td>
                              <td className="portal-notes-cell">{student.notes || '—'}</td>
                              <td className="portal-actions-cell">
                                <button className="portal-icon-button portal-edit-button" aria-label="Tahrirlash" onClick={() => openStudentModal(student)}><Pencil size={16} /></button>
                                {isAdmin && student.status === 'active' && <button className="portal-icon-button portal-delete-button" aria-label="Arxivlash" onClick={async () => {
                                  if (!window.confirm(`${student.full_name} o‘quvchini arxivlaysizmi? Ma’lumotlari va tarixiy yozuvlari saqlanadi.`)) return;
                                  try {
                                    await apiRequest(`/crm/students/${student.id}`, { method: 'DELETE' });
                                    await loadData();
                                    showNotice('O‘quvchi arxivlandi; tarixiy ma’lumotlari saqlandi');
                                  } catch (requestError) { showNotice(requestError.message || 'O‘quvchini arxivlab bo‘lmadi', true); }
                                }}><Archive size={16} /></button>}
                                {isAdmin && student.status !== 'active' && <button className="portal-icon-button portal-edit-button" aria-label="Faollashtirish" title="Faollashtirish" onClick={async () => {
                                  try {
                                    await apiRequest(`/crm/students/${student.id}`, {
                                      method: 'PUT',
                                      body: JSON.stringify({ status: 'active' }),
                                    });
                                    await loadData();
                                    showNotice('O‘quvchi faollashtirildi; kerakli guruhlarga qayta qo‘shing');
                                  } catch (requestError) { showNotice(requestError.message, true); }
                                }}><RotateCcw size={16} /></button>}
                              </td>
                            </tr>
                          ))}
                          {!filteredStudents.length && <EmptyTable colSpan={8} title="O‘quvchilar topilmadi" description={search || groupFilter || studentStatusFilter !== 'active' ? 'Qidiruv yoki filtrni o‘zgartirib ko‘ring.' : 'Birinchi o‘quvchini qo‘shishdan boshlang.'} />}
                        </tbody>
                      </table>
                    </div>
                    <div className="portal-table-footer"><span>{filteredStudents.length} ta o‘quvchi</span></div>
                  </div>
                </>
              )}

              {page === 'dashboard' && isAdmin && (
                <DashboardPage
                  month={dashboardMonth}
                  onMonthChange={setDashboardMonth}
                  stats={dashboardStats?.month === dashboardMonth ? dashboardStats : null}
                  error={dashboardError.month === dashboardMonth ? dashboardError.message : ''}
                  onAddTransaction={openTransactionModal}
                />
              )}

              {page === 'groups' && (
                <>
                  <PageToolbar search={search} onSearch={setSearch} placeholder="Guruh qidirish..." action={isAdmin ? <button className="portal-button portal-button-primary" onClick={() => setModal('group')}><Plus size={17} /> Guruh qo‘shish</button> : null} />
                  {filteredGroups.length ? (
                    <div className="portal-group-grid">
                      {filteredGroups.map((group) => {
                        const count = students.filter((student) => getStudentGroupIds(student).includes(group.id)).length;
                        const teacher = teachers.find((item) => item.id === group.teacher_id);
                        return <article className="portal-group-card" key={group.id}>
                          <div className="portal-group-card-top"><span className="portal-group-icon"><Users size={24} /></span>{isAdmin && <div className="portal-card-actions"><button className="portal-icon-button" aria-label="Guruhni tahrirlash" onClick={() => { setEditingGroup(group); setGroupForm({ name: group.name || '', subject_id: group.subject_id || '', teacher_id: group.teacher_id || '', monthly_fee: String(group.monthly_fee || '') }); setModal('group'); }}><Pencil size={16} /></button><button className="portal-icon-button portal-delete-button" aria-label="Guruhni arxivlash" onClick={() => archiveGroup(group)}><Ellipsis size={19} /></button></div>}</div>
                          <h2>{group.name}</h2><p>{group.subjects?.name || 'Fan biriktirilmagan'}</p>
                          <div className="portal-group-stats"><span><Users size={15} /> {count} ta o‘quvchi</span><span>{money(group.monthly_fee)} so‘m / oy</span></div>
                          <div className="portal-group-teacher"><span className="portal-avatar portal-avatar-small">{(teacher?.full_name || 'O‘').slice(0, 1)}</span><span>{teacher?.full_name || (role === 'teacher' ? 'Siz' : 'O‘qituvchi tayinlanmagan')}</span></div>
                          <button className="portal-button portal-button-outline portal-group-open" onClick={() => { setSelectedGroupId(group.id); goTo('group-detail'); }}>Guruhga o‘tish <ArrowLeft className="portal-arrow-right" size={16} /></button>
                        </article>;
                      })}
                    </div>
                  ) : <EmptyState icon={Users} title="Guruhlar topilmadi" description={groups.length ? 'Qidiruvni o‘zgartirib ko‘ring.' : 'Boshlash uchun birinchi guruhingizni yarating.'} action={isAdmin && !groups.length ? <button className="portal-button portal-button-primary" onClick={() => setModal('group')}><Plus size={17} /> Guruh qo‘shish</button> : null} />}
                </>
              )}

              {page === 'group-detail' && selectedGroup && (
                <>
                  <section className="portal-group-banner">
                    <span className="portal-group-icon portal-group-banner-icon"><Users size={27} /></span>
                    <div className="portal-group-banner-info"><h1>{selectedGroup.name}</h1><p>{groupStudents.length} ta o‘quvchi · {selectedGroup.subjects?.name || 'Fan'}</p></div>
                    <div className="portal-group-banner-actions">
                      <button className="portal-button portal-button-light" onClick={() => openStudentModal()}><UserPlusIcon /> Yangi o‘quvchi yaratish</button>
                      <button className="portal-button portal-button-light" onClick={() => { setExistingStudentIds([]); setModal('existing'); }}><Users size={16} /> Mavjud o‘quvchilarni qo‘shish</button>
                    </div>
                    <div className="portal-group-created">Ro‘yxatdan o‘tgan sana: {formatDate(selectedGroup.created_at?.slice(0, 10))}</div>
                  </section>
                  <div className="portal-group-layout">
                    <nav className="portal-group-tabs">
                      {[
                        ['attendance', CalendarDays, 'Davomat'],
                        ['members', Users, 'A’zolar'],
                        ['payments', CreditCard, 'To‘lovlar'],
                      ].map(([id, Icon, label]) => <button key={id} className={groupTab === id ? 'active' : ''} onClick={() => setGroupTab(id)}><Icon size={17} />{label}</button>)}
                    </nav>
                    {groupTab === 'attendance' && (
                      <div className="portal-subpage">
                        <div className="portal-subpage-heading">
                          <h2>Davomat</h2>
                          <label className="portal-date-control"><CalendarDays size={16} /><input type="date" value={lessonDate} onChange={(event) => { setLessonDate(event.target.value); setMonth(monthOf(event.target.value)); }} /></label>
                        </div>
                        <div className="portal-table-card">
                          <div className="portal-table-scroll">
                            <table className="portal-table portal-attendance-table">
                              <thead><tr><th>№</th><th>Ism</th><th>Aloqa</th><th>Davomat</th><th>Izoh</th><th>Amallar</th></tr></thead>
                              <tbody>
                                {activeAttendanceStudents.map((student, index) => {
                                  const draft = attendanceDrafts[student.id] || {};
                                  return <tr key={student.id}>
                                    <td>{index + 1}</td><td><strong>{student.full_name}</strong><small>ID: {student.student_code} · Sikl: {student.attended_cycle || 0}/{selectedGroup.lessons_per_cycle || 13}</small></td>
                                    <td>{student.phone || students.find((item) => item.id === student.id)?.phone || '—'}</td>
                                    <td><select className="portal-select portal-status-select" value={draft.status || ''} onChange={(event) => setAttendanceDrafts((current) => ({ ...current, [student.id]: { ...current[student.id], status: event.target.value } }))}><option value="">Belgilanmagan</option><option value="keldi">Keldi</option><option value="kelmadi">Kelmadi</option><option value="sababli">Sababli</option></select></td>
                                    <td><input className="portal-input portal-note-input" placeholder="Izoh (ixtiyoriy)" value={draft.note || ''} onChange={(event) => setAttendanceDrafts((current) => ({ ...current, [student.id]: { ...current[student.id], note: event.target.value } }))} /></td>
                                    <td><button className="portal-button portal-button-primary portal-save-small" disabled={busy || !draft.status} onClick={() => saveAttendance(student.id)}><Check size={15} /> Saqlash</button></td>
                                  </tr>;
                                })}
                                {!activeAttendanceStudents.length && <EmptyTable colSpan={6} title="Guruhda o‘quvchi yo‘q" description="Davomat belgilash uchun avval o‘quvchi qo‘shing." />}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      </div>
                    )}
                    {groupTab === 'members' && (
                      <div className="portal-subpage">
                        <div className="portal-subpage-heading"><h2>Guruh a’zolari</h2><span className="portal-muted">{groupStudents.length} ta o‘quvchi</span></div>
                        <div className="portal-table-card"><div className="portal-table-scroll"><table className="portal-table"><thead><tr><th>№</th><th>Ism</th><th>Aloqa</th><th>Yosh</th><th /></tr></thead><tbody>
                          {groupStudents.map((student, index) => <tr key={student.id}><td>{index + 1}</td><td><strong>{student.full_name}</strong><small>ID: {student.student_code}</small></td><td>{student.phone || '—'}</td><td>{student.birth_date ? `${new Date().getFullYear() - new Date(student.birth_date).getFullYear()} yosh` : '—'}</td><td><button className="portal-button portal-button-danger-light" onClick={() => removeStudentFromGroup(student)}>Guruhdan chiqarish</button></td></tr>)}
                          {!groupStudents.length && <EmptyTable colSpan={5} title="Guruhda o‘quvchi yo‘q" description="Mavjud o‘quvchini qo‘shing yoki yangi o‘quvchi yarating." />}
                        </tbody></table></div></div>
                      </div>
                    )}
                    {groupTab === 'payments' && (
                      <div className="portal-subpage">
                        <div className="portal-subpage-heading"><h2>To‘lovlar</h2><label className="portal-date-control"><CalendarDays size={16} /><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label></div>
                        <div className="portal-table-card"><div className="portal-table-scroll"><table className="portal-table"><thead><tr><th>№</th><th>Ism</th><th>Aloqa</th><th>Miqdor</th><th>To‘lov sanasi</th>{isAdmin && <th>Amallar</th>}</tr></thead><tbody>
                          {paymentRows.map((row, index) => <tr key={row.student_id} className={!row.amount ? 'portal-unpaid-row' : ''}><td>{index + 1}</td><td><strong>{row.full_name}</strong><small>ID: {row.student_code}</small></td><td>{row.contact || '—'}</td><td>{isAdmin ? <input className="portal-input portal-payment-input" type="number" min="0" value={paymentDrafts[row.student_id]?.amount || ''} onChange={(event) => setPaymentDrafts((current) => ({ ...current, [row.student_id]: { ...current[row.student_id], amount: event.target.value } }))} /> : `${money(row.amount)} so‘m`}</td><td>{isAdmin ? <input className="portal-input portal-payment-date" type="date" value={paymentDrafts[row.student_id]?.paid_date || today()} onChange={(event) => setPaymentDrafts((current) => ({ ...current, [row.student_id]: { ...current[row.student_id], paid_date: event.target.value } }))} /> : formatDate(row.paid_date)}</td>{isAdmin && <td><button className="portal-button portal-button-primary portal-save-small" disabled={busy} onClick={() => savePayment(row.student_id)}><Check size={15} /> Saqlash</button></td>}</tr>)}
                          {!paymentRows.length && <EmptyTable colSpan={isAdmin ? 6 : 5} title="To‘lov ma’lumoti yo‘q" description="Tanlangan oy uchun to‘lovlar topilmadi." />}
                        </tbody></table></div></div>
                      </div>
                    )}
                  </div>
                </>
              )}

              {page === 'reports' && (
                <>
                  <PageToolbar hideSearch>
                    <select className="portal-select" value={selectedGroupId} onChange={(event) => setSelectedGroupId(event.target.value)}><option value="">Guruhni tanlang</option>{groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select>
                    <label className="portal-date-control"><CalendarDays size={16} /><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} /></label>
                  </PageToolbar>
                  {!selectedGroupId ? <EmptyState icon={ClipboardList} title="Guruh tanlanmagan" description="Davomat hisobotini ko‘rish uchun guruhni tanlang." /> : (
                    <div className="portal-table-card">
                      <div className="portal-report-heading"><div><h2>{selectedGroup?.name || 'Guruh'} — davomat</h2><p>{formatDate(`${month}-01`)} · {attendance.students?.length || 0} nafar o‘quvchi</p></div><div className="portal-report-legend"><span><i className="status-present" /> Keldi</span><span><i className="status-absent" /> Kelmadi</span><span><i className="status-excused" /> Sababli</span><span><i className="status-empty" /> Belgilanmagan</span></div></div>
                      <div className="portal-table-scroll">
                        <table className="portal-table portal-month-grid"><thead><tr><th className="portal-sticky-col">№ · O‘quvchi</th>{days.map((day) => <th key={day}>{day}</th>)}</tr></thead><tbody>
                          {(attendance.students || []).map((student, index) => <tr key={student.id}><td className="portal-sticky-col"><strong>{index + 1}. {student.full_name}</strong><small>ID: {student.student_code}</small></td>{days.map((day) => {
                            const date = `${month}-${String(day).padStart(2, '0')}`;
                            const status = attendance.grid?.[date]?.[student.id];
                            const label = status === 'keldi' ? 'K' : status === 'kelmadi' ? '–' : status === 'sababli' ? 'S' : '·';
                            return <td key={day}><span className={`portal-day-status ${status || 'not-taken'}`} title={`${date}: ${status || 'Belgilanmagan'}`}>{label}</span></td>;
                          })}</tr>)}
                          {!attendance.students?.length && <EmptyTable colSpan={days.length + 1} title="Davomat ma’lumoti yo‘q" description="Guruhda o‘quvchi yo‘q yoki tanlangan oyda dars belgilanmagan." />}
                        </tbody></table>
                      </div>
                    </div>
                  )}
                </>
              )}

              {page === 'teachers' && isAdmin && (
                <>
                  <PageToolbar search={search} onSearch={setSearch} placeholder="O‘qituvchi qidirish..." action={<button className="portal-button portal-button-primary" onClick={() => { setEditingTeacher(null); setTeacherForm({ full_name: '', telegram_id: '', phone: '' }); setModal('teacher'); }}><Plus size={17} /> O‘qituvchi qo‘shish</button>} />
                  <div className="portal-table-card"><div className="portal-table-scroll"><table className="portal-table"><thead><tr><th>№</th><th>Ism-familiya</th><th>Telefon</th><th>Telegram ID</th><th>Guruhlar</th><th>Amallar</th></tr></thead><tbody>
                    {teachers.filter((teacher) => `${teacher.full_name} ${teacher.telegram_id} ${teacher.phone || ''}`.toLowerCase().includes(search.toLowerCase())).map((teacher, index) => <tr key={teacher.id}><td>{index + 1}</td><td><div className="portal-student-cell"><span className="portal-avatar portal-avatar-small">{teacher.full_name?.slice(0, 1)?.toUpperCase()}</span><strong>{teacher.full_name}</strong></div></td><td>{teacher.phone || '—'}</td><td>{teacher.telegram_id}</td><td>{groups.filter((group) => group.teacher_id === teacher.id).length}</td><td className="portal-actions-cell"><button className="portal-icon-button portal-edit-button" aria-label="Tahrirlash" onClick={() => { setEditingTeacher(teacher); setTeacherForm({ full_name: teacher.full_name || '', telegram_id: String(teacher.telegram_id || ''), phone: teacher.phone || '' }); setModal('teacher'); }}><Pencil size={16} /></button><button className="portal-icon-button portal-delete-button" aria-label="O‘chirish" onClick={() => deleteTeacher(teacher)}><Trash2 size={16} /></button></td></tr>)}
                    {!teachers.length && <EmptyTable colSpan={6} title="O‘qituvchilar topilmadi" description="Tizimga birinchi o‘qituvchini qo‘shing." />}
                  </tbody></table></div></div>
                </>
              )}
            </>
          )}
        </section>
      </main>

      {modal === 'student' && <Modal title={editingStudent ? 'O‘quvchini tahrirlash' : 'Talaba yaratish'} onClose={() => setModal('')}><form className="portal-form" onSubmit={saveStudent}>
        <div className="portal-form-grid">
          <Field label="Ism-familiya" required><input className="portal-input" value={studentForm.full_name} onChange={(event) => setStudentForm({ ...studentForm, full_name: event.target.value })} placeholder="Ism va familiyasini kiriting" required /></Field>
          <Field label="Telefon raqami"><input className="portal-input" value={studentForm.phone} onChange={(event) => setStudentForm({ ...studentForm, phone: event.target.value })} placeholder="+998 __ ___ __ __" /></Field>
          <Field label="Tug‘ilgan sana"><input className="portal-input" type="date" value={studentForm.birth_date} onChange={(event) => setStudentForm({ ...studentForm, birth_date: event.target.value })} /></Field>
          <div className="portal-field"><span>Guruhlar</span><div className="portal-group-checkboxes">{groups.map((group) => <label key={group.id} className="portal-group-check"><input type="checkbox" checked={studentForm.group_ids.includes(group.id)} onChange={(event) => setStudentForm((current) => ({ ...current, group_ids: event.target.checked ? [...current.group_ids, group.id] : current.group_ids.filter((id) => id !== group.id) }))} /><span>{group.name}</span></label>)}{!groups.length && <span className="portal-muted">Hozircha guruh yo‘q</span>}</div></div>
          <Field label="Ota-onaning telefoni"><input className="portal-input" value={studentForm.father} onChange={(event) => setStudentForm({ ...studentForm, father: event.target.value })} placeholder="Ota telefoni" /></Field>
          <Field label="Qo‘shimcha kontakt"><input className="portal-input" value={studentForm.mother} onChange={(event) => setStudentForm({ ...studentForm, mother: event.target.value })} placeholder="Ona yoki vasiy telefoni" /></Field>
          <Field label="Izohlar" wide><textarea className="portal-input portal-textarea" value={studentForm.notes} onChange={(event) => setStudentForm({ ...studentForm, notes: event.target.value })} placeholder="Qo‘shimcha ma’lumot..." /></Field>
        </div>
        <ModalActions onCancel={() => setModal('')} busy={busy} submitLabel={editingStudent ? 'Ma’lumotni saqlash' : 'Ma’lumotni saqlash'} />
      </form></Modal>}

      {modal === 'group' && <Modal title={editingGroup ? 'Guruhni tahrirlash' : 'Guruh yaratish'} onClose={() => { setModal(''); setEditingGroup(null); }}><form className="portal-form" onSubmit={saveGroup}>
        <Field label="Guruh nomi" required><input className="portal-input" value={groupForm.name} onChange={(event) => setGroupForm({ ...groupForm, name: event.target.value })} placeholder="Guruh nomini kiriting" required /></Field>
        <div className="portal-form-grid">
          <Field label="Fan" required><select className="portal-select portal-input" value={groupForm.subject_id} onChange={(event) => setGroupForm({ ...groupForm, subject_id: event.target.value })} required><option value="">Fan tanlang</option>{subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}</select></Field>
          <Field label="O‘qituvchi"><select className="portal-select portal-input" value={groupForm.teacher_id} onChange={(event) => setGroupForm({ ...groupForm, teacher_id: event.target.value })}><option value="">O‘qituvchini tanlang</option>          {teachers.map((teacher) => <option key={teacher.id} value={teacher.id}>{teacher.full_name}</option>)}</select></Field>
          <Field label="Oylik to‘lov (so‘m)"><input className="portal-input" type="number" min="0" value={groupForm.monthly_fee} onChange={(event) => setGroupForm({ ...groupForm, monthly_fee: event.target.value })} placeholder="0" /></Field>
        </div>
        <ModalActions onCancel={() => { setModal(''); setEditingGroup(null); }} busy={busy} submitLabel={editingGroup ? 'Saqlash' : 'Guruh yaratish'} />
      </form></Modal>}

      {modal === 'teacher' && <Modal title={editingTeacher ? 'O‘qituvchini tahrirlash' : 'O‘qituvchi qo‘shish'} onClose={() => setModal('')}><form className="portal-form" onSubmit={saveTeacher}>
        <Field label="Ism-familiya" required><input className="portal-input" value={teacherForm.full_name} onChange={(event) => setTeacherForm({ ...teacherForm, full_name: event.target.value })} required placeholder="Ism-familiyasini kiriting" /></Field>
        <Field label="Telegram ID" required={!editingTeacher}><input className="portal-input" value={teacherForm.telegram_id} onChange={(event) => setTeacherForm({ ...teacherForm, telegram_id: event.target.value })} required={!editingTeacher} inputMode="numeric" placeholder="Telegram ID" /></Field>
        <Field label="Telefon raqami"><input className="portal-input" value={teacherForm.phone} onChange={(event) => setTeacherForm({ ...teacherForm, phone: event.target.value })} placeholder="+998 __ ___ __ __" /></Field>
        <ModalActions onCancel={() => setModal('')} busy={busy} submitLabel={editingTeacher ? 'Saqlash' : 'O‘qituvchi qo‘shish'} />
      </form></Modal>}

      {modal === 'transaction' && <Modal
        title={transactionForm.type === 'income' ? 'Tushum qo‘shish' : 'Xarajat qo‘shish'}
        onClose={() => setModal('')}
      ><form className="portal-form" onSubmit={saveTransaction}>
        <div className="portal-form-grid">
          <Field label="Kategoriya" required><input className="portal-input" value={transactionForm.category} onChange={(event) => setTransactionForm({ ...transactionForm, category: event.target.value })} placeholder={transactionForm.type === 'income' ? 'Masalan, boshqa tushum' : 'Masalan, ijara'} required /></Field>
          <Field label="Summa (so‘m)" required><input className="portal-input" type="number" min="0.01" step="0.01" value={transactionForm.amount} onChange={(event) => setTransactionForm({ ...transactionForm, amount: event.target.value })} required /></Field>
          <Field label="Sana" required><input className="portal-input" type="date" value={transactionForm.transaction_date} onChange={(event) => setTransactionForm({ ...transactionForm, transaction_date: event.target.value })} required /></Field>
          <Field label="To‘lov usuli"><select className="portal-select portal-input" value={transactionForm.payment_method} onChange={(event) => setTransactionForm({ ...transactionForm, payment_method: event.target.value })}><option value="cash">Naqd</option><option value="card">Karta / o‘tkazma</option></select></Field>
          <Field label="Izoh" wide><textarea className="portal-input portal-textarea" value={transactionForm.description} onChange={(event) => setTransactionForm({ ...transactionForm, description: event.target.value })} placeholder="Qo‘shimcha izoh (ixtiyoriy)" /></Field>
        </div>
        <ModalActions onCancel={() => setModal('')} busy={busy} submitLabel="Saqlash" />
      </form></Modal>}

      {modal === 'existing' && <Modal title="Mavjud o‘quvchilarni qo‘shish" onClose={() => setModal('')}><form className="portal-form" onSubmit={addExistingStudents}>
        <p className="portal-modal-description">Guruhga qo‘shmoqchi bo‘lgan o‘quvchilarni tanlang.</p>
        <div className="portal-existing-list">{unassignedStudents.map((student) => <label key={student.id} className="portal-check-row"><input type="checkbox" checked={existingStudentIds.includes(student.id)} onChange={(event) => setExistingStudentIds((current) => event.target.checked ? [...current, student.id] : current.filter((id) => id !== student.id))} /><span><strong>{student.full_name}</strong><small>ID: {student.student_code}</small></span></label>)}{!unassignedStudents.length && <p className="portal-muted">Qo‘shish mumkin bo‘lgan o‘quvchi yo‘q.</p>}</div>
        <ModalActions onCancel={() => setModal('')} busy={busy} submitLabel="Tanlanganlarni qo‘shish" />
      </form></Modal>}

      {modal === 'created' && createdStudent && <Modal title="O‘quvchi yaratildi" onClose={() => setModal('')}><div className="portal-created"><span className="portal-created-check"><Check size={24} /></span><p>O‘quvchi muvaffaqiyatli yaratildi.</p><strong>{createdStudent.full_name}</strong><span>O‘quvchi kodi</span><b>{createdStudent.student_code}</b><button className="portal-button portal-button-primary" onClick={() => setModal('')}>Yopish</button></div></Modal>}
    </div>
  );
}

function UserPlusIcon() {
  return <Users size={16} />;
}

function PageToolbar({ children, search, onSearch, placeholder, action, hideSearch = false }) {
  return <div className="portal-toolbar">
    <div className="portal-toolbar-filters">
      {!hideSearch && <label className="portal-search"><Search size={17} /><input value={search} onChange={(event) => onSearch?.(event.target.value)} placeholder={placeholder} /></label>}
      {children}
    </div>
    {action}
  </div>;
}

function EmptyTable({ colSpan, title, description }) {
  return <tr><td className="portal-empty-cell" colSpan={colSpan}><strong>{title}</strong><span>{description}</span></td></tr>;
}

function EmptyState({ icon: Icon, title, description, action }) {
  return <div className="portal-empty-state"><span className="portal-empty-icon"><Icon size={28} /></span><h2>{title}</h2><p>{description}</p>{action}</div>;
}

function Field({ label, required, wide, children }) {
  return <label className={`portal-field ${wide ? 'portal-field-wide' : ''}`}><span>{label}{required && <i> *</i>}</span>{children}</label>;
}

function Modal({ title, onClose, children }) {
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') onClose();
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return <div className="portal-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><section className="portal-modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}><header className="portal-modal-header"><h2>{title}</h2><button type="button" className="portal-icon-button" aria-label="Yopish" onClick={onClose}><X size={19} /></button></header>{children}</section></div>;
}

function ModalActions({ onCancel, busy, submitLabel }) {
  return <div className="portal-modal-actions"><button type="button" className="portal-button portal-button-outline" onClick={onCancel}>Bekor qilish</button><button type="submit" className="portal-button portal-button-primary" disabled={busy}>{busy ? 'Saqlanmoqda…' : submitLabel}</button></div>;
}

function dashboardMonthLabel(month) {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString('uz-UZ', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function DashboardPage({ month, onMonthChange, stats, error, onAddTransaction }) {
  const maxAmount = Math.max(
    1,
    ...(stats?.monthlyTrend || []).flatMap((item) => [item.income, item.expenses]),
  );
  const monthlyTrend = stats?.monthlyTrend || [];

  return (
    <div className="portal-dashboard">
      <div className="portal-dashboard-heading">
        <div>
          <h1>Bosh menyu</h1>
          <p>Markazning oylik moliyaviy ko‘rsatkichlari va so‘nggi amaliyotlari.</p>
          {stats && <span className="portal-dashboard-active-count">Faol o‘quvchilar: <strong>{money(stats.activeStudents)}</strong></span>}
        </div>
        <div className="portal-dashboard-controls">
          <label className="portal-date-control" aria-label="Hisobot oyi">
            <CalendarDays size={16} />
            <input type="month" value={month} onChange={(event) => {
              if (event.target.value) onMonthChange(event.target.value);
            }} />
          </label>
          <button type="button" className="portal-button portal-button-outline" onClick={() => onAddTransaction('expense')}><Plus size={16} /> Xarajat qo‘shish</button>
          <button type="button" className="portal-button portal-button-primary" onClick={() => onAddTransaction('income')}><Plus size={16} /> Tushum qo‘shish</button>
        </div>
      </div>

      {error ? (
        <div className="portal-inline-error" role="alert">{error}</div>
      ) : !stats ? (
        <div className="portal-dashboard-loading"><span className="portal-spinner" /> Statistika yuklanmoqda…</div>
      ) : (
        <>
          <section className="portal-dashboard-kpis" aria-label={`${dashboardMonthLabel(month)} asosiy ko‘rsatkichlari`}>
            <KpiCard icon={Users} tone="violet" label="Yangi o‘quvchilar (bu oy)" value={money(stats.newStudents)} suffix="nafar" />
            <KpiCard icon={TrendingUp} tone="green" label="Jami tushum" value={money(stats.income)} suffix="so‘m" />
            <KpiCard icon={TrendingDown} tone="red" label="Jami xarajat" value={money(stats.expenses)} suffix="so‘m" />
            <KpiCard icon={Wallet} tone="blue" label="Sof foyda" value={money(stats.netProfit)} suffix="so‘m" />
          </section>

          <div className="portal-dashboard-panels">
            <section className="portal-dashboard-panel">
              <header className="portal-dashboard-panel-header">
                <div><h2>Oylik dinamika</h2><p>Tushum va xarajatlar taqqoslanishi</p></div>
              </header>
              <div className="portal-dashboard-legend"><span><i className="portal-dashboard-legend-income" /> Tushum</span><span><i className="portal-dashboard-legend-expense" /> Xarajat</span></div>
              <div className="portal-dashboard-chart">
                {monthlyTrend.map((item) => (
                  <div className="portal-dashboard-month" key={item.month}>
                    <strong>{dashboardMonthLabel(item.month).split(' ')[0]}</strong>
                    <div className="portal-dashboard-month-bars">
                      <div className="portal-dashboard-bar-row" aria-label={`Tushum: ${money(item.income)} so‘m`}>
                      <span className="portal-dashboard-bar-track"><i className="portal-dashboard-bar-income" style={{ width: `${(item.income / maxAmount) * 100}%` }} /></span>
                        <small>{money(item.income)}</small>
                      </div>
                      <div className="portal-dashboard-bar-row" aria-label={`Xarajat: ${money(item.expenses)} so‘m`}>
                      <span className="portal-dashboard-bar-track"><i className="portal-dashboard-bar-expense" style={{ width: `${(item.expenses / maxAmount) * 100}%` }} /></span>
                        <small>{money(item.expenses)}</small>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="portal-dashboard-panel">
              <header className="portal-dashboard-panel-header">
                <div><h2>So‘nggi tushum va xarajatlar</h2><p>{dashboardMonthLabel(month)} · so‘nggi 10 ta amaliyot</p></div>
              </header>
              <div className="portal-table-scroll">
                <table className="portal-table portal-dashboard-table">
                  <thead><tr><th>Turi</th><th>Kategoriya</th><th>Izoh</th><th>Summa</th><th>Sana</th></tr></thead>
                  <tbody>
                    {stats.recentTransactions.map((transaction) => (
                      <tr key={transaction.id}>
                        <td><span className={`portal-status-badge ${transaction.type === 'income' ? 'portal-dashboard-income-badge' : 'portal-dashboard-expense-badge'}`}>{transaction.type === 'income' ? 'Tushum' : 'Xarajat'}</span></td>
                        <td>{transaction.category}</td>
                        <td className="portal-dashboard-description">{transaction.description || '—'}</td>
                        <td className="portal-dashboard-amount">{money(transaction.amount)} so‘m</td>
                        <td>{formatDate(transaction.transaction_date)}</td>
                      </tr>
                    ))}
                    {!stats.recentTransactions.length && <EmptyTable colSpan={5} title="Amaliyotlar yo‘q" description="Tanlangan oyda tushum yoki xarajat qayd etilmagan." />}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
}

function KpiCard({ icon: Icon, tone, label, value, suffix }) {
  return (
    <article className={`portal-dashboard-kpi portal-dashboard-kpi-${tone}`}>
      <span className="portal-dashboard-kpi-icon"><Icon size={19} /></span>
      <span className="portal-dashboard-kpi-label">{label}</span>
      <strong className="portal-dashboard-kpi-value">{value}</strong>
      <span className="portal-dashboard-kpi-suffix">{suffix}</span>
    </article>
  );
}
