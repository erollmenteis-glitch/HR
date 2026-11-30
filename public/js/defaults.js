// Default evaluation content for a private school. Admins can edit everything in "Evaluation Setup".
export const DEFAULT_COMPETENCIES = [
  ['Teaching & Learning', 'Lesson planning and preparation'],
  ['Teaching & Learning', 'Teaching methods and student engagement'],
  ['Teaching & Learning', 'Assessment, marking and feedback to students'],
  ['Teaching & Learning', 'Use of technology and learning resources'],
  ['Classroom & Student Care', 'Classroom management and discipline'],
  ['Classroom & Student Care', 'Student care, safety and wellbeing'],
  ['Professionalism', 'Punctuality and attendance'],
  ['Professionalism', 'Professional development and self-improvement'],
  ['Professionalism', 'Ethics, integrity and school code of conduct'],
  ['Professionalism', 'Communication with parents'],
  ['Teamwork & School Community', 'Collaboration with colleagues'],
  ['Teamwork & School Community', 'Participation in school activities and events']
].map(([section, title], i) => ({ id: 'c' + (i + 1), section, title }));

export const DEFAULT_TEMPLATES = [
  {
    name: 'Teacher KPIs', staffType: 'teacher',
    indicators: [
      ['Average student achievement score in subjects taught', 25, 75, '%', true],
      ['Student pass rate', 20, 95, '%', true],
      ['Lesson plans submitted on time', 15, 100, '%', true],
      ['Attendance rate (teaching days)', 15, 98, '%', true],
      ['Professional development / training hours', 10, 20, 'hours', true],
      ['Parent & student satisfaction score', 15, 4, 'out of 5', true]
    ]
  },
  {
    name: 'Support Staff KPIs', staffType: 'support',
    indicators: [
      ['Tasks completed on time', 30, 95, '%', true],
      ['Attendance rate', 20, 98, '%', true],
      ['Service satisfaction score (staff / parents)', 25, 4, 'out of 5', true],
      ['Errors or complaints', 15, 2, 'cases', false],
      ['Training hours', 10, 10, 'hours', true]
    ]
  },
  {
    name: 'Management KPIs', staffType: 'management',
    indicators: [
      ['Department / school targets achieved', 30, 100, '%', true],
      ['Staff retention in team', 20, 90, '%', true],
      ['Projects delivered on schedule', 20, 90, '%', true],
      ['Parent satisfaction score', 20, 4, 'out of 5', true],
      ['Budget variance', 10, 5, '%', false]
    ]
  }
].map(t => ({
  ...t,
  indicators: t.indicators.map(([title, weight, target, unit, higherIsBetter], i) =>
    ({ id: 'k' + (i + 1), title, weight, target, unit, higherIsBetter }))
}));

export const DOC_CATEGORIES = {
  contract: 'Employment contract',
  id: 'ID card / Passport',
  license: 'Teaching license',
  certificate: 'Degree / Certificate',
  training: 'Training certificate',
  medical: 'Medical / Health check',
  leave: 'Leave request',
  warning: 'Warning / Disciplinary',
  policy: 'School policy / Handbook',
  form: 'HR form / Template',
  other: 'Other'
};

// Suggestions shown in the staff form and the Excel template ("Lists" sheet). Any other value can still be typed.
export const POSITIONS = [
  'School Director', 'Principal', 'Vice Principal', 'Head of Primary', 'Head of Secondary', 'Head of Early Years',
  'Head of Department', 'Curriculum Coordinator', 'IB Coordinator', 'Homeroom Teacher', 'Subject Teacher',
  'English Teacher', 'Mathematics Teacher', 'Science Teacher', 'Khmer Language Teacher', 'Thai Language Teacher', 'Chinese Teacher',
  'Social Studies Teacher', 'Art Teacher', 'Music Teacher', 'Physical Education Teacher', 'ICT Teacher',
  'Early Years Teacher', 'Teaching Assistant', 'Special Educational Needs (SEN) Teacher', 'School Counselor',
  'Librarian', 'School Nurse', 'Admissions Officer', 'HR Officer', 'Accountant', 'Finance Officer',
  'Administrative Officer', 'Receptionist', 'IT Support', 'Driver', 'Security Guard', 'Housekeeper / Cleaner',
  'Maintenance Technician'
];

export const NATIONALITIES = [
  'Cambodian', 'Thai', 'American', 'British', 'Australian', 'Canadian', 'New Zealander', 'Irish', 'South African', 'Filipino',
  'Indian', 'Chinese', 'Japanese', 'Korean', 'Singaporean', 'Malaysian', 'Burmese', 'Cambodian', 'Lao', 'Vietnamese',
  'Indonesian', 'French', 'German', 'Dutch', 'Spanish', 'Italian', 'Russian', 'Other'
];
