import type { AccountSectionEntry } from "@/components/account/accountSection";
import { EmailSection } from "@/components/account/sections/EmailSection";
import { ProfileSection } from "@/components/account/sections/ProfileSection";
import { SignInSecuritySection } from "@/components/account/sections/SignInSecuritySection";
import { WorkspaceSection } from "@/components/account/sections/WorkspaceSection";
import { YourClassesSection } from "@/components/account/sections/YourClassesSection";
import { YourDataSection } from "@/components/account/sections/YourDataSection";

/**
 * The account page's sections, in the order they are drawn (#702). The page, its side navigation
 * and the gallery's account screen all read this one list. To add a section: write
 * `src/components/account/sections/<Name>Section.tsx` and add one entry here, in place.
 * No placeholder sections: an entry goes in when its section has something real in it.
 */
export const ACCOUNT_SECTIONS: readonly AccountSectionEntry[] = [
  { id: "profile", title: "Profile", audience: "all", component: ProfileSection },
  {
    id: "sign-in-and-security",
    title: "Sign-in and security",
    audience: "all",
    component: SignInSecuritySection,
  },
  { id: "email", title: "Email", audience: "all", component: EmailSection },
  // Your data: download (#706); delete your account (#708) joins it as a second sub-block.
  { id: "your-data", title: "Your data", audience: "all", component: YourDataSection },
  { id: "workspace", title: "Workspace", audience: "teacher", component: WorkspaceSection },
  { id: "your-classes", title: "Your classes", audience: "student", component: YourClassesSection },
];
