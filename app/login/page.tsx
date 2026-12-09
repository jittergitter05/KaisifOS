import { isCustomAuthConfigured } from '@/lib/auth';
import { getCandidateProfileAsync } from '@/lib/profile';
import { siteConfig } from '@/config/site';
import LoginForm from '@/components/LoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const profile = await getCandidateProfileAsync();
  const brandName = profile.system_name || siteConfig.name;
  const customAuthConfigured = isCustomAuthConfigured();

  return <LoginForm brandName={brandName} customAuthConfigured={customAuthConfigured} />;
}
