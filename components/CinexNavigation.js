'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase-browser';
import { getAccount } from '@/lib/cinexvideo-client';

const MAESTRO_ON = process.env.NEXT_PUBLIC_CINEX_MAESTRO === 'on';

/**
 * One labelled set of links. On wide screens it is a button that opens a
 * dropdown; in the phone and tablet menu it is a heading with its links below.
 */
function NavGroup({ id, label, trigger, isOpen, isCurrent, onToggle, className = '', children }) {
  return (
    <div className={`cinex-nav-group ${className}${isOpen ? ' is-open' : ''}`}>
      <button
        type="button"
        className={`cinex-nav-trigger${isCurrent ? ' is-current' : ''}`}
        aria-expanded={isOpen}
        aria-controls={id}
        onClick={onToggle}
      >
        {trigger}
        <svg className="cinex-nav-chevron" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <span className="cinex-nav-heading" aria-hidden="true">{label}</span>
      <div id={id} className="cinex-nav-panel" role="group" aria-label={label}>{children}</div>
    </div>
  );
}

export default function CinexNavigation({ showFeatures = false }) {
  const router = useRouter();
  const pathname = usePathname() || '';
  const headerRef = useRef(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [openGroup, setOpenGroup] = useState(null);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isPartner, setIsPartner] = useState(false);

  // Escape, a tap outside, or tabbing away closes whatever is open.
  useEffect(() => {
    if (!isMenuOpen && !openGroup) return undefined;

    function closeAll() {
      setIsMenuOpen(false);
      setOpenGroup(null);
    }
    function closeOnEscape(event) {
      if (event.key !== 'Escape') return;
      const opener = headerRef.current?.querySelector(
        isMenuOpen ? '.cinex-menu-toggle' : '.cinex-nav-group.is-open .cinex-nav-trigger',
      );
      closeAll();
      opener?.focus();
    }
    function closeOnOutside(event) {
      const inside = isMenuOpen
        ? headerRef.current?.contains(event.target)
        : event.target.closest?.('.cinex-nav-group.is-open');
      if (!inside) closeAll();
    }

    document.addEventListener('keydown', closeOnEscape);
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('focusin', closeOnOutside);
    return () => {
      document.removeEventListener('keydown', closeOnEscape);
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('focusin', closeOnOutside);
    };
  }, [isMenuOpen, openGroup]);

  useEffect(() => {
    let active = true;
    let subscription;

    try {
      const supabase = createClient();
      supabase.auth.getSession().then(({ data }) => {
        if (active) {
          setUser(data.session?.user || null);
          setAuthReady(true);
        }
      }).catch(() => {
        if (active) setAuthReady(true);
      });
      const listener = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) {
          setUser(session?.user || null);
          setAuthReady(true);
          if (!session) setIsAdmin(false);
        }
      });
      subscription = listener.data.subscription;
    } catch {
      setAuthReady(true);
    }

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  // The admin area is server-authorised on every request; this flag only
  // decides whether the entry point is shown, so a stale value cannot grant
  // access to anything.
  useEffect(() => {
    if (!user) {
      setIsAdmin(false);
      setIsPartner(false);
      return undefined;
    }

    let active = true;
    getAccount()
      .then((account) => {
        if (active) {
          setIsAdmin(Boolean(account?.is_admin || account?.is_super_admin));
          setIsPartner(Boolean(account?.partner));
        }
      })
      .catch(() => {
        if (active) setIsAdmin(false);
      });

    return () => {
      active = false;
    };
  }, [user]);

  function closeMenu() {
    setIsMenuOpen(false);
    setOpenGroup(null);
  }

  function toggleGroup(name) {
    setOpenGroup((current) => (current === name ? null : name));
  }

  const isAt = (href) => pathname === href || pathname.startsWith(`${href}/`);
  const linkProps = (href) => ({
    href,
    onClick: closeMenu,
    'aria-current': isAt(href) ? 'page' : undefined,
  });

  async function handleSignOut() {
    closeMenu();
    try {
      await createClient().auth.signOut();
    } finally {
      setUser(null);
      setIsAdmin(false);
      router.replace('/auth');
      router.refresh();
    }
  }

  return (
    <header className="cinex-header cinex-container" ref={headerRef}>
      <Link href="/" className="cinex-home-mark" aria-label="CineXVideo home" onClick={closeMenu}>
        <img src="/favicon.jpg" alt="" aria-hidden="true" />
        <span className="cinex-wordmark" aria-hidden="true">CineX<span>Video</span></span>
      </Link>
      <button
        type="button"
        className={`cinex-menu-toggle${isMenuOpen ? ' is-open' : ''}`}
        aria-expanded={isMenuOpen}
        aria-controls="cinex-primary-navigation"
        aria-label={isMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        onClick={() => setIsMenuOpen((open) => !open)}
      >
        <span aria-hidden="true" />
        <span aria-hidden="true" />
        <span aria-hidden="true" />
      </button>
      <nav
        id="cinex-primary-navigation"
        className={`cinex-nav${isMenuOpen ? ' is-open' : ''}`}
        aria-label="Primary navigation"
      >
        <NavGroup
          id="cinex-nav-create"
          label="Create"
          trigger="Create"
          isOpen={openGroup === 'create'}
          isCurrent={['/create', '/music-video', '/maestro'].some(isAt)}
          onToggle={() => toggleGroup('create')}
        >
          <Link {...linkProps('/create')}>Make a video</Link>
          <Link {...linkProps('/music-video')}>Make a music video</Link>
          {MAESTRO_ON && <Link {...linkProps('/maestro')}>Make an anime cartoon</Link>}
        </NavGroup>
        {authReady && user && (
          <>
            <Link href="/dashboard" onClick={closeMenu} aria-current={isAt('/dashboard') ? 'page' : undefined}>My projects</Link>
            <Link {...linkProps('/studio')}>Studio</Link>
          </>
        )}
        <Link {...linkProps('/pricing')}>Pricing</Link>
        <Link {...linkProps('/premieres')} className="cinex-nav-soon">Premieres <span>Soon</span></Link>
        {showFeatures && authReady && !user && <a href="#features" onClick={closeMenu}>Features</a>}
        {authReady && user ? (
          <NavGroup
            id="cinex-nav-account"
            className="cinex-nav-account"
            label="Account"
            trigger={<span>Account</span>}
            isOpen={openGroup === 'account'}
            isCurrent={['/account', '/payouts', '/admin'].some(isAt)}
            onToggle={() => toggleGroup('account')}
          >
            {user.email && <span className="cinex-nav-email">{user.email}</span>}
            <Link {...linkProps('/account')}>Account and credits</Link>
            {isPartner && <Link {...linkProps('/payouts')}>Payouts</Link>}
            {isAdmin && <Link {...linkProps('/admin')}>Admin</Link>}
            <button type="button" className="cinex-nav-action" onClick={handleSignOut}>Sign out</button>
          </NavGroup>
        ) : authReady ? (
          <Link {...linkProps('/auth')} className="cinex-nav-signin">Sign in</Link>
        ) : (
          <span className="cinex-nav-auth-loading" aria-hidden="true">Account</span>
        )}
      </nav>
    </header>
  );
}
