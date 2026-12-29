// One outline icon set, 16px on a 24 grid, 1.5px stroke.
const Icon = ({ children, ...props }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
    {children}
  </svg>
);

export const TodayIcon = (p) => (
  <Icon {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Icon>
);
export const PillIcon = (p) => (
  <Icon {...p}><rect x="3" y="8.5" width="18" height="7" rx="3.5" transform="rotate(-35 12 12)" /><path d="m9.2 8 5.6 8" /></Icon>
);
export const PeopleIcon = (p) => (
  <Icon {...p}><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><path d="M16 5.8a3 3 0 0 1 0 5.4M18 19a5.5 5.5 0 0 0-2.5-4.6" /></Icon>
);
export const PlanIcon = (p) => (
  <Icon {...p}><rect x="3.5" y="6" width="17" height="12" rx="2.5" /><path d="M3.5 10h17M7 14.5h3" /></Icon>
);
export const SettingsIcon = (p) => (
  <Icon {...p}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></Icon>
);
export const PlusIcon = (p) => (<Icon {...p}><path d="M12 5v14M5 12h14" /></Icon>);
export const MenuIcon = (p) => (<Icon {...p}><path d="M4 7h16M4 12h16M4 17h16" /></Icon>);
export const CloseIcon = (p) => (<Icon {...p}><path d="m6 6 12 12M18 6 6 18" /></Icon>);
export const CheckIcon = (p) => (<Icon {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>);
export const AlertIcon = (p) => (<Icon {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5M12 16.2v.3" /></Icon>);
export const RefreshIcon = (p) => (<Icon {...p}><path d="M19 12a7 7 0 1 1-2.1-5M19 4.5V8h-3.5" /></Icon>);
export const SignOutIcon = (p) => (<Icon {...p}><path d="M10 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2H10M15 8l4 4-4 4M19 12H9.5" /></Icon>);

// The four forms the backend knows: tablet, capsule, syrup, ointment.
const forms = {
  tablet: (p) => (<Icon {...p}><circle cx="12" cy="12" r="7.5" /><path d="M7 12h10" /></Icon>),
  capsule: PillIcon,
  syrup: (p) => (<Icon {...p}><path d="M9.5 3.5h5M10 3.5v3l-2.5 3V19a1.5 1.5 0 0 0 1.5 1.5h6a1.5 1.5 0 0 0 1.5-1.5V9.5L14 6.5v-3" /><path d="M7.5 13h9" /></Icon>),
  ointment: (p) => (<Icon {...p}><path d="M8 8.5h8l-1 11.5H9z" /><path d="M10 8.5V6h4v2.5M10.5 3.5h3V6h-3z" /></Icon>),
};
export const FORMS = ["tablet", "capsule", "syrup", "ointment"];
export function FormIcon({ form, ...props }) {
  const Glyph = forms[String(form).toLowerCase()] || forms.tablet;
  return <Glyph className="form-icon" {...props} />;
}

export function BrandMark(props) {
  return (
    <svg viewBox="0 0 32 32" className="brand-mark" aria-hidden="true" {...props}>
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <g transform="rotate(-40 16 16)">
        <rect x="6" y="11.5" width="20" height="9" rx="4.5" fill="none" stroke="#fff" strokeWidth="2" />
        <path d="M16 11.5h5.5a4.5 4.5 0 0 1 0 9H16z" fill="#fff" />
      </g>
    </svg>
  );
}
