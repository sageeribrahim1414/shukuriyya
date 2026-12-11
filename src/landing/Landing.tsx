import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '@fontsource-variable/bricolage-grotesque'
import './landing.css'
import { useTheme } from '../theme/ThemeProvider'
import { FALLBACK, intl, spaced, type PublicInfo } from './publicInfo'

/* Small line icons, drawn to one stroke weight so they sit together. */
const Icon = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const Pin = () => <Icon><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></Icon>
const Drop = ({ size }: { size?: number }) => <Icon size={size}><path d="M12 3.2C9 7 6 10.2 6 14a6 6 0 0 0 12 0c0-3.8-3-7-6-10.8Z" /><path d="M9.2 14.4a3 3 0 0 0 2.4 2.4" /></Icon>
const Phone = ({ size }: { size?: number }) => <Icon size={size}><path d="M5 4.5h3.3l1.6 4-2 1.3a11 11 0 0 0 5.3 5.3l1.3-2 4 1.6V18a1.8 1.8 0 0 1-1.9 1.8A14.700 14.700 0 0 1 3.200 6.400 1.800 1.800 0 0 1 5 4.500Z" /></Icon>
const Arrow = () => <Icon size={20}><path d="M7 17 17 7M8.500 7H17v8.500" /></Icon>
const Lock = () => <Icon size={17}><rect x="5" y="10.500" width="14" height="9.500" rx="2.500" /><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500" /></Icon>
const Chat = () => <Icon size={20}><path d="M4 18.500 5.200 15A7.600 7.600 0 1 1 8.800 18L4 18.500Z" /></Icon>
const Clip = () => <Icon size={26}><rect x="5" y="4.500" width="14" height="16" rx="2.500" /><path d="M9 4.500h6v2.200H9zM8.500 12.500l2.200 2.200 4.300-4.600" /></Icon>
const Truck = () => <Icon size={26}><path d="M3 6.500h11V16H3zM14 9.500h3.800l3.200 3.300V16h-7z" /><circle cx="7.500" cy="17.500" r="1.800" /><circle cx="17.500" cy="17.500" r="1.800" /></Icon>

/** Fades things in as they scroll into view (and does nothing for people who asked for less motion). */
function useReveal() {
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>('.fx-reveal')]
    if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return }
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { rootMargin: '0px 0px -8% 0px', threshold: 0.12 })
    els.forEach((e) => io.observe(e))
    return () => io.disconnect()
  }, [])
}
const d = (s: number): CSSProperties => ({ ['--d' as string]: `${s}s` })

export default function Landing({ info, signedIn }: { info: PublicInfo | null; signedIn: boolean }) {
  const i = info ?? FALLBACK
  const { forceLight } = useTheme()
  const [scrolled, setScrolled] = useState(false)
  const [menu, setMenu] = useState(false)
  const name = i.company_name?.trim() ? i.company_name.replace(/\s+/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : 'Shukuriyya'
  const place = [i.city, i.country].filter(Boolean).join(', ') || 'Gombe, Nigeria'
  const street = [i.address, i.city].filter(Boolean).join(', ')
  const wa = (text: string) => `https://wa.me/${intl(i.phone)}?text=${encodeURIComponent(text)}`

  useEffect(() => { forceLight(true); return () => forceLight(false) }, [forceLight])        // the landing page is always light
  useReveal()
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12)
    on(); window.addEventListener('scroll', on, { passive: true })
    return () => window.removeEventListener('scroll', on)
  }, [])

  const staff = signedIn ? { to: '/home', label: 'Open the system' } : { to: '/login', label: 'Staff login' }
  // start downloading the staff system the moment someone reaches for the button, so it opens instantly
  const warm = () => { void import('../StaffApp') }
  const links: [string, string][] = [['about', 'About'], ['supply', 'What we supply'], ['order', 'How to order'], ['contact', 'Contact']]

  return (
    <div className="fx">
      <a href="#main" className="fx-skip">Skip to the content</a>

      <header className={`fx-head ${scrolled || menu ? 'on' : ''}`}>
        <div className="fx-head-in">
          <a href="#top" className="fx-brand" aria-label={`${name}, home`}>
            <img src="/logo-sm.webp" alt="" width="42" height="42" />
            <span><b>Shukuriyya</b><small>TABLE WATER</small></span>
          </a>
          <nav className="fx-nav" aria-label="Main">
            {links.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
          </nav>
          <Link to={staff.to} className="fx-staff wide" onMouseEnter={warm} onFocus={warm} onTouchStart={warm}><Lock /> {staff.label}</Link>
          <button className="fx-burger" aria-label={menu ? 'Close the menu' : 'Open the menu'} aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round">{menu ? <path d="M6 6l12 12M18 6 6 18" /> : <path d="M4 8h16M4 16h16" />}</svg>
          </button>
        </div>
        {menu && (
          <div className="fx-menu" onClick={() => setMenu(false)}>
            {links.map(([id, label]) => <a key={id} href={`#${id}`}>{label}</a>)}
            <Link to={staff.to} className="fx-staff"><Lock /> {staff.label}</Link>
          </div>
        )}
      </header>

      <main id="main">
        {/* ------------------------------------------------ hero */}
        <section className="fx-hero" id="top">
          <div className="fx-hero-grid">
            <div>
              <span className="fx-pill fx-reveal"><i /> {place}</span>
              <h1 className="fx-reveal" style={d(0.08)}>
                Table water, by the bag, from{' '}
                <em>Gombe<svg viewBox="0 0 200 20" preserveAspectRatio="none" aria-hidden="true"><path d="M3 12c22-9 44 8 66 0s44-9 66 0 44 6 62-2" /></svg></em>.
              </h1>
              <p className="fx-lede fx-reveal" style={d(0.16)}>
                {name} supplies sachet water to shops, distributors and households. Tell us how much you need and we will take it from there.
              </p>
              <div className="fx-cta fx-reveal" style={d(0.24)}>
                <a className="fx-btn solid" href={`tel:+${intl(i.phone)}`}><Phone size={20} /> Call {spaced(i.phone)}</a>
                <a className="fx-btn ghost" href={wa('Hello, I would like to place an order for sachet water.')} target="_blank" rel="noopener noreferrer"><Chat /> Message on WhatsApp</a>
              </div>
              <p className="fx-small fx-reveal" style={d(0.3)}>Shops, distributors, events and homes are all welcome.</p>
            </div>

            <div className="fx-art fx-reveal" style={d(0.18)} aria-hidden="true">
              <svg className="fx-ripples" viewBox="0 0 400 400"><circle cx="200" cy="200" r="190" /><circle cx="200" cy="200" r="190" /><circle cx="200" cy="200" r="190" /></svg>
              <div className="fx-photo"><img src="/logo.webp" alt="" width="560" height="560" fetchPriority="high" /></div>
              <span className="fx-tape" />
              <div className="fx-tag"><small>Order line</small><b>{spaced(i.phone)}</b></div>
              <svg className="fx-badge" viewBox="0 0 120 120">
                <circle cx="60" cy="60" r="58" fill="#fcfbf7" stroke="#0a2540" strokeWidth="1.5" />
                <g className="spin"><path id="fx-circ" d="M60 60m-45 0a45 45 0 1 1 90 0a45 45 0 1 1-90 0" fill="none" /><text><textPath href="#fx-circ" textLength="276" lengthAdjust="spacing">SACHET WATER · BY THE BAG · GOMBE · </textPath></text></g>
                <g transform="translate(46 46)" color="#154a94"><Drop size={28} /></g>
              </svg>
            </div>
          </div>
          <svg className="fx-wave" viewBox="0 0 1440 80" preserveAspectRatio="none" aria-hidden="true"><path fill="#fcfbf7" d="M0 48c120 28 240 32 360 12s240-48 360-40 240 44 360 48 240-20 360-34v46H0z" /></svg>
        </section>

        {/* ------------------------------------------------ plain facts */}
        <section className="fx-facts" aria-label="At a glance">
          <ul>
            <li className="fx-reveal"><span className="fx-ico"><Pin /></span><div><b>{place}</b><span>{i.address || 'Find us in town'}</span></div></li>
            <li className="fx-reveal" style={d(0.08)}><span className="fx-ico"><Drop /></span><div><b>Sachet water</b><span>Sold by the bag</span></div></li>
            <li className="fx-reveal" style={d(0.16)}><span className="fx-ico"><Phone /></span><div><b>Order by phone</b><span>or on WhatsApp</span></div></li>
          </ul>
        </section>

        {/* ------------------------------------------------ about */}
        <section className="fx-sec" id="about">
          <div className="fx-about">
            <div className="fx-reveal">
              <span className="fx-eyebrow">About us</span>
              <h2>Plain, dependable water for everyday life.</h2>
            </div>
            <div className="body fx-reveal" style={d(0.1)}>
              <p>{name} is a water business based in {i.city || 'Gombe'}. We supply sachet water by the bag to shops and distributors, and to households and events that need a larger quantity.</p>
              <p>We like dealing with us to be simple. You tell us what you need, we tell you the price and when it can be ready, and we settle the details of collection or delivery together.</p>
              <div className="fx-sign">
                <div><small>Based in</small><b>{place}</b></div>
                <div><small>Order line</small><b>{spaced(i.phone)}</b></div>
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ supply */}
        <section className="fx-sec fx-supply" id="supply">
          <div className="fx-head2 fx-reveal">
            <div><span className="fx-eyebrow">What we supply</span><h2>Water for the shelf, the shop and the party.</h2></div>
            <p>Not sure how much you need? Call us and we will help you work it out.</p>
          </div>
          <ol className="fx-rows">
            {([
              ['01', 'Sachet water, by the bag', 'Our everyday product, packed for selling on or for drinking at home.'],
              ['02', 'Regular supply for shops and distributors', 'Keep your shelves full. Tell us what you sell and we will agree a routine that works for you.'],
              ['03', 'Bigger orders for events and households', 'A ceremony, a busy season, a full house: give us the date and the quantity.'],
            ] as const).map(([n, t, p], k) => (
              <li key={n} className="fx-reveal" style={d(k * 0.08)}>
                <span className="n">{n}</span><h3>{t}</h3><p>{p}</p>
                <a className="go" href={wa(`Hello, I would like to ask about: ${t}.`)} target="_blank" rel="noopener noreferrer" aria-label={`Ask us about ${t}`}><Arrow /></a>
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------ how to order */}
        <section className="fx-sec" id="order">
          <div className="fx-head2 fx-reveal">
            <div><span className="fx-eyebrow">How to order</span><h2>Three steps, no forms.</h2></div>
          </div>
          <ol className="fx-steps">
            {([
              [<Phone key="a" size={26} />, 'Call or message us', 'Phone or WhatsApp us with what you need and when you need it.'],
              [<Clip key="b" />, 'We confirm', 'We give you the price and tell you when your order can be ready.'],
              [<Truck key="c" />, 'Collect or arrange delivery', 'Come and collect, or agree the delivery details with us.'],
            ] as const).map(([ic, t, p], k) => (
              <li key={t} className="fx-reveal" style={d(k * 0.1)}>
                <span className="fx-num">{ic}</span><h3>{t}</h3><p>{p}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------ contact */}
        <section className="fx-sec fx-contact" id="contact">
          <div className="fx-contact-grid">
            <div className="fx-reveal">
              <span className="fx-eyebrow">Contact</span>
              <h2>Ready when you are.</h2>
              <p style={{ maxWidth: '30rem', opacity: 0.85 }}>Call, or send us a message. We would rather talk it through than have you guess.</p>
              <div className="fx-call">
                <a href={`tel:+${intl(i.phone)}`}>{spaced(i.phone)}</a>
                {i.phone2 && <a href={`tel:+${intl(i.phone2)}`}>{spaced(i.phone2)}</a>}
              </div>
              <div className="fx-cta">
                <a className="fx-btn light" href={wa('Hello, I would like to place an order for sachet water.')} target="_blank" rel="noopener noreferrer"><Chat /> Message on WhatsApp</a>
              </div>
            </div>
            <div className="fx-detail fx-reveal" style={d(0.12)}>
              <div><small>Find us</small><span>{street || place}</span><br /><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${street} ${i.country ?? ''}`.trim())}`} target="_blank" rel="noopener noreferrer">Open in Google Maps</a></div>
              {i.email && <div><small>Email</small><a href={`mailto:${i.email}`}>{i.email}</a></div>}
              <div><small>Phone and WhatsApp</small><span>{[spaced(i.phone), spaced(i.phone2)].filter(Boolean).join('  ·  ')}</span></div>
            </div>
          </div>
        </section>
      </main>

      <footer className="fx-foot">
        <div className="fx-foot-in">
          <span>© {new Date().getFullYear()} {name}. {place}.</span>
          <Link to={staff.to}>{staff.label}</Link>
        </div>
      </footer>
    </div>
  )
}
