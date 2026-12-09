export const siteConfig = {
  name: 'KaisifOS',
  author: 'Shaik Kaisif Basha',
  tagline: 'Smart Job Tracker & Career Page Scout',
  description:
    'Monitors official company career pages, scores openings against your resume and preferences using free AI models, and prepares tailored application notes and follow-ups in one calm workspace.',
  githubRepo: 'https://github.com/jittergitter05/KaisifOS',
  freehireAttributionUrl: 'https://github.com/strelov1/freehire',
  workflows: {
    jobScoutSchedule: '0 4 * * 0,1,3,5',
    jobScoutHuman: 'Sun, Mon, Wed, Fri · 09:30 IST',
    replyTrackerSchedule: '30 3 * * 1-5',
    replyTrackerHuman: 'Mon–Fri · 09:00 IST',
  },
  features: [
    {
      step: '01',
      title: 'Watch real company career pages',
      description:
        'Add any company careers URL directly in the app. KaisifOS auto-detects Greenhouse, Lever, Ashby, Workday, Workable, SmartRecruiters, Recruitee, and custom pages — no flaky job-board scrapers required.',
    },
    {
      step: '02',
      title: 'Score every role honestly',
      description:
        'Each opening is scored out of 100 across role match, skills, experience level, and location/pay using OpenRouter’s free-only model pool with automatic fallback across healthy free models.',
    },
    {
      step: '03',
      title: 'Apply faster & never miss a follow-up',
      description:
        'Generate grounded resume bullets, hiring-manager outreach, and screening Q&As backed strictly by your real proof metrics, then track applications and recruiter replies in one clean board.',
    },
  ],
};
