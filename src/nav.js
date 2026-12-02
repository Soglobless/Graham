'use strict';

// Simple stroke icons (24x24). Kept inline so the site works offline and under a strict CSP.
const ICONS = {
  dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
  students: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c2 .8 3.5 2.6 3.5 5.7"/>',
  teachers: '<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5"/><path d="M22 9v6"/>',
  classes: '<path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 21.5V4.5"/><path d="M9 7h7"/>',
  payments: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20M6 15h4"/>',
  receipts: '<path d="M6 2h12v20l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  reports: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  users: '<path d="M12 2l8 3v6c0 5-3.4 9-8 11-4.6-2-8-6-8-11V5z"/><path d="M9 12l2 2 4-4"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  announcements: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  inbox: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 7l10 7 10-7"/>',
  website: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2c3 3 4.5 6.5 4.5 10S15 19 12 22C9 19 7.500 15.500 7.500 12S9 5 12 2z"/>',
  attendance: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18M8 2v4M16 2v4M9 15l2 2 4-4"/>',
  results: '<path d="M9 3h6l1 2h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h3z"/><path d="M8 12l2.500 2.500L16 9"/>',
  materials: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  subjects: '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
  fees: '<path d="M20 12V8a2 2 0 0 0-2-2H5a2 2 0 0 1 0-4h12"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
  profile: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.400 3.600-7 8-7s8 2.600 8 7"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.300-4.300"/>',
  print: '<path d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>'
};
function icon(name, size = 18) {
  return `<svg class="ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

const NAV = {
  admin: [
    { section: 'Overview' },
    { href: '/admin', label: 'Dashboard', icon: 'dashboard', exact: true },
    { section: 'People' },
    { href: '/admin/students', label: 'Students', icon: 'students' },
    { href: '/admin/teachers', label: 'Teachers', icon: 'teachers' },
    { href: '/admin/classes', label: 'Classes', icon: 'classes' },
    { section: 'Finance' },
    { href: '/admin/payments', label: 'Payments', icon: 'payments' },
    { href: '/admin/receipts', label: 'Receipts', icon: 'receipts' },
    { href: '/admin/reports', label: 'Reports', icon: 'reports' },
    { section: 'School' },
    { href: '/admin/announcements', label: 'Announcements', icon: 'announcements' },
    { href: '/admin/enquiries', label: 'Enquiries', icon: 'inbox' },
    { href: '/admin/website', label: 'Website', icon: 'website' },
    { href: '/admin/users', label: 'Users', icon: 'users' },
    { href: '/admin/settings', label: 'Settings', icon: 'settings' }
  ],
  bursar: [
    { section: 'Overview' },
    { href: '/admin', label: 'Dashboard', icon: 'dashboard', exact: true },
    { section: 'Finance' },
    { href: '/admin/students', label: 'Students', icon: 'students' },
    { href: '/admin/payments', label: 'Payments', icon: 'payments' },
    { href: '/admin/receipts', label: 'Receipts', icon: 'receipts' },
    { href: '/admin/reports', label: 'Reports', icon: 'reports' }
  ],
  teacher: [
    { href: '/teacher', label: 'Dashboard', icon: 'dashboard', exact: true },
    { href: '/teacher/classes', label: 'My Classes', icon: 'classes' },
    { href: '/teacher/students', label: 'Students', icon: 'students' },
    { href: '/teacher/attendance', label: 'Attendance', icon: 'attendance' },
    { href: '/teacher/results', label: 'Results', icon: 'results' },
    { href: '/teacher/materials', label: 'Materials', icon: 'materials' },
    { href: '/teacher/profile', label: 'Profile', icon: 'profile' }
  ],
  student: [
    { href: '/student', label: 'Dashboard', icon: 'dashboard', exact: true },
    { href: '/student/profile', label: 'Profile', icon: 'profile' },
    { href: '/student/subjects', label: 'Subjects', icon: 'subjects' },
    { href: '/student/results', label: 'Results', icon: 'results' },
    { href: '/student/attendance', label: 'Attendance', icon: 'attendance' },
    { href: '/student/fees', label: 'Fees', icon: 'fees' },
    { href: '/student/payments', label: 'Payments', icon: 'payments' },
    { href: '/student/receipts', label: 'Receipts', icon: 'receipts' },
    { href: '/student/announcements', label: 'Announcements', icon: 'announcements' }
  ]
};
const navFor = role => NAV[role] || [];

module.exports = { icon, navFor, ICONS };
