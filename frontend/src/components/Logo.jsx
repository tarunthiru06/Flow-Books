export default function Logo({ className = "w-8 h-8" }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" className={className}>
      <rect width="100" height="100" rx="24" fill="#D96B43"/>
      <path d="M28 26C28 26 34 24 50 28C66 24 72 26 72 26V70C72 70 65 68 50 72C35 68 28 70 28 70V26Z" fill="#FAF8F5"/>
      <path d="M50 28V72" stroke="#D96B43" strokeWidth="3" strokeLinecap="round"/>
      <path d="M35 38C40 37 46 38 46 38" stroke="#D96B43" strokeWidth="2.5" strokeLinecap="round"/>
      <path d="M35 48C40 47 46 48 46 48" stroke="#D96B43" strokeWidth="2.5" strokeLinecap="round"/>
      <path d="M54 38C54 38 60 37 65 38" stroke="#D96B43" strokeWidth="2.5" strokeLinecap="round"/>
      <path d="M54 48C54 48 60 47 65 48" stroke="#D96B43" strokeWidth="2.5" strokeLinecap="round"/>
      <circle cx="50" cy="79" r="3" fill="#FAF8F5"/>
    </svg>
  );
}
