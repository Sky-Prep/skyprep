export interface BlueprintSubject {
  name: string;
  weight: number;
  topics: string[];
}

export interface BoardBlueprint {
  id: string;
  name: string;
  shortName: string;
  totalItems: number;
  note: string;
  subjects: BlueprintSubject[];
}

export const BOARD_BLUEPRINTS: BoardBlueprint[] = [
  {
    id: 'psychologist',
    name: 'Psychologist Board Blueprint',
    shortName: 'Psychologist board',
    totalItems: 100,
    note: 'Based on the PRC Board for Psychologists Table of Specifications (February 2023). Weights: 20% / 25% / 30% / 25%.',
    subjects: [
      {
        name: 'Theories of Personality',
        weight: 20,
        topics: [
          'Major tenets of psychoanalytic, psychodynamic, behavioral, trait, humanistic, existential, biological, and evolutionary theories',
          'Strengths and limitations of personality theories',
          'Globalization and Filipino values and behavior',
          'Sikolohiyang Filipino concepts, traditions, and values',
          'Applying personality theories in school, industry, family, and community settings',
        ],
      },
      {
        name: 'Counseling and Psychotherapy',
        weight: 25,
        topics: [
          'Psychoanalytic, psychodynamic, cognitive, behavioral, humanistic, existential, constructivist, and systemic approaches',
          'Goals and steps of counseling and psychotherapy',
          'Microskills and therapeutic responses',
          'Therapist-client issues, challenges, and responses',
          'Philippine laws, ethics, and standards of practice',
          'Research methods in counseling and psychotherapy',
        ],
      },
      {
        name: 'Psychological Assessment',
        weight: 30,
        topics: [
          'Psychometric properties: reliability, validity, utility, and principles of assessment',
          'Test development, standardization, norms, and item analysis',
          'Psychological tests and test batteries in school, industrial, and clinical settings',
          'Commonly used cognitive, personality, and projective tests',
          'Report writing and ethical standards in assessment',
        ],
      },
      {
        name: 'Abnormal Psychology',
        weight: 25,
        topics: [
          'Clinical manifestations of psychopathology across the lifespan',
          'DSM-5-TR and ICD classification, differential diagnosis, and case formulation',
          'Psychodynamic, behavioral, cognitive, attachment, and family systems explanations',
          'Culture, social forces, risk, and protective factors',
          'Mental health issues in workplace, school, community, hospital, and justice settings',
          'Ethics, Philippine mental health law, and professional standards',
        ],
      },
    ],
  },
  {
    id: 'psychometrician',
    name: 'Psychometrician Board Blueprint',
    shortName: 'Psychometrician board',
    totalItems: 100,
    note: 'Based on the PRC Board for Psychometricians Table of Specifications (February 2023). Weights: 20% / 40% / 20% / 20%.',
    subjects: [
      {
        name: 'Developmental Psychology',
        weight: 20,
        topics: [
          'Nature, nurture, heredity, and environment',
          'Research methods and ethics in developmental psychology',
          'Developmental theories: Freud, Erikson, Piaget, Kohlberg, Bronfenbrenner, Vygotsky, Ainsworth, Mahler, Marcia, behaviorism, social learning, and evolutionary theory',
          'Developmental principles, stages, tasks, challenges, and milestones across the lifespan',
        ],
      },
      {
        name: 'Psychological Assessment',
        weight: 40,
        topics: [
          'Psychometric properties and principles',
          'Test construction, standardization, norms, and item analysis',
          'Uses, benefits, and limitations of assessment tools',
          'Selection of assessment methods and instruments',
          'Test administration, scoring, interpretation, and usage',
          'Ethical principles and standards of practice',
        ],
      },
      {
        name: 'Abnormal Psychology',
        weight: 20,
        topics: [
          'Normal and abnormal manifestations of behavior in social context',
          'DSM-5 psychological disorders and specific symptoms',
          'Theoretical approaches to the etiology of psychological disorders',
          'Psychological interventions and their efficacy',
          'Socio-cultural factors and ethics in diagnosis',
          'Global health crisis, mental health law, and RA 11036',
        ],
      },
      {
        name: 'Industrial / Organizational Psychology',
        weight: 20,
        topics: [
          'Organization theory, models, and concepts',
          'Organizational structure, design, departmentation, delegation, span of control, and chain of command',
          'Human resource development and human resource management',
          'Group and team dynamics',
          'Organizational change and development',
        ],
      },
    ],
  },
];

export const CHRA_COVERAGE = {
  set1: [
    'Base pay',
    'Job evaluation',
    'Pay compression',
    'Compensable factors',
    'Wages',
    'Variable pay',
    'Direct and indirect compensation',
    'Extrinsic and intrinsic rewards',
    'Salaries',
    'Job design',
    'Job rotation',
    'Job specifications',
    'Performance standards',
    'On-the-job training',
    'Reinforcement',
    'Hiring and training costs',
    'Benchmarking',
    'Onboarding',
    'Outsourcing',
    'Turnover',
    'Work-life balance',
  ],
  set2: [
    'Labor standards',
    'Employer-employee relationships',
    'Four-fold test of employer-employee relationship',
    'Labor-only contracting',
    'Job contracting',
    'Private employment agency',
    'Private recruitment agency',
    'Temporary employment',
    'Probationary employment',
    'Regular employment',
    'Seasonal employment',
    'Standards of working conditions set by law',
    'Normal work hours',
    'Extended working time',
    'Overtime and overtime computation',
    'Compressed work week',
    'Work-all-you-can scheme',
    'Regular holiday pay',
    'Night shift differential',
    'Premium pay',
    'Rest day',
    'Service incentive leave',
    'Vacation leave',
    'Sick leave',
    'Minimum wage',
    'Thirteenth-month pay',
    'Special leave for women',
    'Maternity leave',
    'Solo parent leave',
    'RA 9262: violence against women and children',
    'RA 9710: Magna Carta for Women',
    'Retirement',
    'Just causes for dismissal',
    'Formation of an employee labor union',
    'Collective bargaining',
    'Certification election',
    'Labor arbiter',
  ],
} as const;

export const BOARD_GUIDE_SOURCES = [
  {
    label: 'PRC Table of Specifications (Google Drive)',
    href: 'https://drive.google.com/drive/folders/1z_eYUFhfN1QtUiMYgvKj_HgsE_en9nVM?usp=sharing',
  },
  {
    label: 'CHRA specific coverage (HREAP)',
    href: 'https://drive.google.com/drive/folders/1z_eYUFhfN1QtUiMYgvKj_HgsE_en9nVM?usp=sharing',
  },
  {
    label: 'Philippine Labor Code',
    href: 'https://blr.dole.gov.ph/2014/12/11/labor-code-of-the-philippines/',
  },
];

export interface CustomCoverage {
  id: string;
  course: string;
  subject: string;
  exam: string;
  link: string;
  notes: string;
  createdAt: string;
}

const CUSTOM_COVERAGE_KEY = 'skyprep.custom-coverage';

export function loadCustomCoverage(): CustomCoverage[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const parsed = JSON.parse(localStorage.getItem(CUSTOM_COVERAGE_KEY) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((item): item is CustomCoverage => Boolean(item?.id && item?.course))
      : [];
  } catch {
    return [];
  }
}

export function saveCustomCoverage(entries: CustomCoverage[]): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(CUSTOM_COVERAGE_KEY, JSON.stringify(entries));
}

export function addCustomCoverage(entry: Omit<CustomCoverage, 'id' | 'createdAt'>): CustomCoverage[] {
  const next = [
    ...loadCustomCoverage(),
    { ...entry, id: `cov_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, createdAt: new Date().toISOString() },
  ];
  saveCustomCoverage(next);
  return next;
}

export function removeCustomCoverage(id: string): CustomCoverage[] {
  const next = loadCustomCoverage().filter((entry) => entry.id !== id);
  saveCustomCoverage(next);
  return next;
}

export function customCoverageContext(subjectName: string): string {
  const target = normalize(subjectName);
  const entries = loadCustomCoverage().filter((entry) => {
    const subject = normalize(entry.subject);
    const course = normalize(entry.course);
    if (subject && subject === target) return true;
    if (!course) return false;
    return course === target || target.includes(course) || course.includes(target);
  });
  if (!entries.length) return '';
  return entries
    .slice(0, 5)
    .map((entry) =>
      [
        `Custom coverage — ${entry.course}${entry.subject ? ` / ${entry.subject}` : ''}${entry.exam ? ` (${entry.exam})` : ''}:`,
        entry.notes.trim() ? entry.notes.trim() : '- Use the linked official TOS to guide the scope and weighting.',
        entry.link.trim() ? `Official TOS / coverage: ${entry.link.trim()}` : '',
      ]
        .filter(Boolean)
        .join('\n')
    )
    .join('\n\n');
}

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function blueprintSubjectFor(blueprint: BoardBlueprint, subjectName: string): BlueprintSubject | undefined {
  const target = normalize(subjectName);
  return blueprint.subjects.find((subject) => normalize(subject.name) === target);
}

export function boardContextForSubject(subjectName: string): string {
  const target = normalize(subjectName);
  const custom = customCoverageContext(subjectName);
  for (const blueprint of BOARD_BLUEPRINTS) {
    const subject = blueprint.subjects.find((item) => normalize(item.name) === target);
    if (subject) {
      return [
        `${blueprint.name} coverage for ${subject.name} (${subject.weight}% of the exam):`,
        ...subject.topics.map((topic) => `- ${topic}`),
        'Write original items in the style of previous Philippine board questions. Do not claim to reproduce or copy actual exam questions.',
        custom,
      ]
        .filter(Boolean)
        .join('\n');
    }
  }
  if (target.includes('compensation') || target.includes('human resource')) {
    return [
      'CHRA Set 1 specific coverage:',
      ...CHRA_COVERAGE.set1.slice(0, 21).map((topic) => `- ${topic}`),
      'Write original CHRA-style items. Do not claim to reproduce or copy actual exam questions.',
      custom,
    ]
      .filter(Boolean)
      .join('\n');
  }
  if (target.includes('labor') || target.includes('employment')) {
    return [
      'CHRA Set 2 specific coverage:',
      ...CHRA_COVERAGE.set2.slice(0, 37).map((topic) => `- ${topic}`),
      'Write original CHRA-style items. Do not claim to reproduce or copy actual exam questions.',
      custom,
    ]
      .filter(Boolean)
      .join('\n');
  }
  return custom;
}

export function allocateBlueprintQuotas(
  blueprint: BoardBlueprint,
  total: number,
  availableBySubject: Record<string, number>
): Record<string, number> {
  const entries = blueprint.subjects
    .map((subject) => ({
      name: subject.name,
      weight: subject.weight,
      available: Math.max(0, availableBySubject[subject.name] ?? 0),
    }))
    .filter((entry) => entry.available > 0);
  if (!entries.length || total <= 0) return {};
  const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  const quotas: Record<string, number> = {};
  let assigned = 0;
  const exact = entries.map((entry) => {
    const raw = (total * entry.weight) / totalWeight;
    const count = Math.min(entry.available, Math.floor(raw));
    quotas[entry.name] = count;
    assigned += count;
    return { ...entry, raw, fraction: raw - Math.floor(raw) };
  });
  let remaining = total - assigned;
  const order = exact.slice().sort((a, b) => b.fraction - a.fraction);
  while (remaining > 0) {
    let progressed = false;
    for (const entry of order) {
      if (remaining <= 0) break;
      if (quotas[entry.name] < entry.available) {
        quotas[entry.name] += 1;
        remaining -= 1;
        progressed = true;
      }
    }
    if (!progressed) break;
  }
  return quotas;
}
