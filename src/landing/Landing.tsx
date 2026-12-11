import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import '@fontsource-variable/bricolage-grotesque'
import './landing.css'
import { useTheme } from '../theme/ThemeProvider'
import { FALLBACK, intl, niceName, spaced, type PublicInfo } from './publicInfo'

/* Small line icons, drawn to one stroke weight so they sit together. */
const Icon = ({ children, size = 22 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
)
const Pin = () => <Icon><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></Icon>
const Cube = () => <Icon><path d="M12 3 4 7.500v9L12 21l8-4.500v-9L12 3Z" /><path d="M4 7.500 12 12l8-4.500M12 12v9" /></Icon>
const Phone = ({ size }: { size?: number }) => <Icon size={size}><path d="M5 4.500h3.300l1.600 4-2 1.300a11 11 0 0 0 5.300 5.300l1.300-2 4 1.600V18a1.800 1.800 0 0 1-1.900 1.800A14.700 14.700 0 0 1 3.200 6.400 1.800 1.800 0 0 1 5 4.500Z" /></Icon>
const Arrow = () => <Icon size={20}><path d="M7 17 17 7M8.500 7H17v8.500" /></Icon>
const Lock = () => <Icon size={17}><rect x="5" y="10.500" width="14" height="9.500" rx="2.500" /><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500" /></Icon>
const Chat = () => <Icon size={20}><path d="M4 18.500 5.200 15A7.600 7.600 0 1 1 8.800 18L4 18.500Z" /></Icon>
const List = () => <Icon size={26}><rect x="5" y="4.500" width="14" height="16" rx="2.500" /><path d="M9 4.500h6v2.200H9zM8.500 11.500h7M8.500 15h5" /></Icon>
const Tag = () => <Icon size={26}><path d="M3.500 12.500V5a1.500 1.500 0 0 1 1.500-1.500h7.500L21 12l-8.500 8.500-9-8Z" /><circle cx="8.200" cy="8.200" r="1.300" /></Icon>
const Truck = () => <Icon size={26}><path d="M3 6.500h11V16H3zM14 9.500h3.800l3.200 3.300V16h-7z" /><circle cx="7.500" cy="17.500" r="1.800" /><circle cx="17.500" cy="17.500" r="1.800" /></Icon>

/** What the shop supplies. Edit this list to match the shop's real range: nothing else on the page needs to change. */
const RANGE: readonly (readonly [string, string, string])[] = [
  ['01', 'Cement and concrete', 'Cement and the everyday materials that go into a foundation, a slab or a mix.'],
  ['02', 'Blocks, sand and stone', 'Blocks and the sand and granite that go with them, for walls, floors and drainage.'],
  ['03', 'Iron rods and steel', 'Reinforcement and structural steel for columns, beams and lintels.'],
  ['04', 'Roofing and ceiling', 'Roofing sheets, timber and ceiling materials, with the fixings to go with them.'],
  ['05', 'Tiles, paint and finishes', 'The finishing: tiles, paint and the materials that make a building look done.'],
  ['06', 'Plumbing and electrical', 'Pipes, fittings, cables and the small parts that always get forgotten.'],
]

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

/** A wall going up, drawn course by course: the only picture on the page, so it needs no photograph and loads instantly. */
function Wall() {
  const bricks = useMemo(() => {
    const out: { x: number; y: number; tone: number; i: number }[] = []
    const rise = [6, 5, 5, 4, 3, 3, 2, 1, 1]          // how many courses are already laid in each column: a build in progress
    let n = 0
    for (let r = 0; r < 9; r++) {
      for (let c = -1; c < 9; c++) {
        const x = c * 62 + (r % 2 ? -31 : 0)
        const col = Math.min(8, Math.max(0, Math.round(x / 62)))
        if (x < -56 || x > 476 || r < 9 - rise[col]) continue
        const tone = (r * 7 + c * 3 + 20) % 17 === 0 ? 3 : (r * 5 + c * 2 + 30) % 3
        out.push({ x, y: 18 + r * 32, tone, i: n++ })
      }
    }
    return out
  }, [])
  return (
    <svg className="fx-wall" viewBox="0 0 480 330" role="img" aria-label="A brick wall going up">
      <g>
        {bricks.map((b) => <rect key={b.i} className={`b${b.tone}`} x={Math.max(0, b.x)} y={b.y} width={b.x < 0 ? 58 + b.x : Math.min(58, 480 - b.x)} height="28" rx="2" style={{ ['--i' as string]: b.i }} />)}
      </g>
      <path className="fx-dim" d="M0 322H480M0 316v12M480 316v12" />
    </svg>
  )
}

export default function Landing({ info, signedIn }: { info: PublicInfo | null; signedIn: boolean }) {
  const i = info ?? FALLBACK
  const { forceLight } = useTheme()
  const [scrolled, setScrolled] = useState(false)
  const [menu, setMenu] = useState(false)
  const [logoBroken, setLogoBroken] = useState(false)
  const name = niceName(i.company_name)
  const place = [i.city, i.country].filter(Boolean).join(', ')
  const street = [i.address, i.city].filter(Boolean).join(', ')
  const callable = intl(i.phone).length >= 10
  const wa = (text: string) => `https://wa.me/${intl(i.phone)}?text=${encodeURIComponent(text)}`
  const hello = `Hello, I would like a price from ${name}.`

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
  const mark = i.logo && !logoBroken
    ? <img src={i.logo} alt="" width="42" height="42" onError={() => setLogoBroken(true)} />
    : <span className="mono" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>

  return (
    <div className="fx">
      <a href="#main" className="fx-skip">Skip to the content</a>

      <header className={`fx-head ${scrolled || menu ? 'on' : ''}`}>
        <div className="fx-head-in">
          <a href="#top" className="fx-brand" aria-label={`${name}, home`}>
            {mark}
            <span><b>{name}</b><small>BUILDING MATERIALS</small></span>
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
              {place && <span className="fx-pill fx-reveal"><i /> {place}</span>}
              <h1 className="fx-reveal" style={d(0.08)}>
                Everything the job needs, <em>supplied</em> in one call.
              </h1>
              <p className="fx-lede fx-reveal" style={d(0.16)}>
                {name} supplies building materials to builders, contractors and homeowners. Tell us what you are building and when you need it, and we will give you a price.
              </p>
              {callable && (
                <div className="fx-cta fx-reveal" style={d(0.24)}>
                  <a className="fx-btn solid" href={`tel:+${intl(i.phone)}`}><Phone size={20} /> Call {spaced(i.phone)}</a>
                  <a className="fx-btn ghost" href={wa(hello)} target="_blank" rel="noopener noreferrer"><Chat /> Get a price on WhatsApp</a>
                </div>
              )}
              <p className="fx-small fx-reveal" style={d(0.3)}>Contractors, developers and homeowners are all welcome.</p>
            </div>

            <div className="fx-art fx-reveal" style={d(0.18)}>
              <Wall />
              {callable && <div className="fx-tag"><small>Order line</small><b>{spaced(i.phone)}</b></div>}
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ plain facts */}
        <section className="fx-facts" aria-label="At a glance">
          <ul>
            <li className="fx-reveal"><span className="fx-ico"><Pin /></span><div><b>{place || 'Visit us'}</b><span>{i.address || 'Ask us for directions'}</span></div></li>
            <li className="fx-reveal" style={d(0.08)}><span className="fx-ico"><Cube /></span><div><b>Building materials</b><span>From the foundation to the finish</span></div></li>
            <li className="fx-reveal" style={d(0.16)}><span className="fx-ico"><Phone /></span><div><b>Ask for a price</b><span>by phone or on WhatsApp</span></div></li>
          </ul>
        </section>

        {/* ------------------------------------------------ about */}
        <section className="fx-sec" id="about">
          <div className="fx-about">
            <div className="fx-reveal">
              <span className="fx-eyebrow">About us</span>
              <h2>A supplier you can plan a build around.</h2>
            </div>
            <div className="body fx-reveal" style={d(0.1)}>
              <p>{name} supplies building materials to builders, contractors and developers, and to homeowners putting up or improving their own place{i.city ? ` in ${i.city}` : ''}.</p>
              <p>Dealing with us is meant to be simple. You tell us what the job needs and when, and we tell you what we have, what it costs and when it can be ready. Collection or delivery is settled together, before you pay.</p>
              <div className="fx-sign">
                {place && <div><small>Based in</small><b>{place}</b></div>}
                {callable && <div><small>Order line</small><b>{spaced(i.phone)}</b></div>}
              </div>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------ supply */}
        <section className="fx-sec fx-supply" id="supply">
          <div className="fx-head2 fx-reveal">
            <div><span className="fx-eyebrow">What we supply</span><h2>From the first bag to the last fitting.</h2></div>
            <p>Not on the list? Ask. We will tell you straight away whether we can get it.</p>
          </div>
          <ol className="fx-range">
            {RANGE.map(([n, t, p], k) => (
              <li key={n} className="fx-reveal" style={d((k % 3) * 0.08)}>
                <span className="n">{n}</span>
                <h3>{t}</h3>
                <p>{p}</p>
                {callable && <a className="go" href={wa(`Hello, I would like a price for: ${t}.`)} target="_blank" rel="noopener noreferrer" aria-label={`Ask us about ${t}`}><span>Ask for a price</span><Arrow /></a>}
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------ trade */}
        <section className="fx-trade" aria-label="Contractors and bulk orders">
          <div className="fx-trade-in fx-reveal">
            <div>
              <span className="fx-eyebrow">Contractors and bulk orders</span>
              <h2>Pricing a whole project?</h2>
              <p>Send us your list of materials and the quantities. We will go through it with you and quote it together, so you can budget before the first delivery.</p>
            </div>
            {callable && <a className="fx-btn amber" href={wa('Hello, I have a list of materials for a project and would like a quote.')} target="_blank" rel="noopener noreferrer"><Chat /> Send us your list</a>}
          </div>
        </section>

        {/* ------------------------------------------------ how to order */}
        <section className="fx-sec" id="order">
          <div className="fx-head2 fx-reveal">
            <div><span className="fx-eyebrow">How to order</span><h2>Three steps, no forms.</h2></div>
          </div>
          <ol className="fx-steps">
            {([
              [<List key="a" />, 'Tell us what you need', 'Call or message us with the materials and the quantities, or just describe the job.'],
              [<Tag key="b" />, 'We quote and confirm', 'We give you the price and tell you when everything can be ready.'],
              [<Truck key="c" />, 'Collect or have it delivered', 'Come and collect, or agree the delivery details with us before you pay.'],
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
              <h2>Tell us what you are building.</h2>
              <p style={{ maxWidth: '30rem', opacity: 0.85 }}>Call, or send us a message. We would rather talk it through than have you guess.</p>
              {callable && (
                <div className="fx-call">
                  <a href={`tel:+${intl(i.phone)}`}>{spaced(i.phone)}</a>
                  {intl(i.phone2).length >= 10 && <a href={`tel:+${intl(i.phone2)}`}>{spaced(i.phone2)}</a>}
                </div>
              )}
              {callable && (
                <div className="fx-cta">
                  <a className="fx-btn light" href={wa(hello)} target="_blank" rel="noopener noreferrer"><Chat /> Message on WhatsApp</a>
                </div>
              )}
            </div>
            <div className="fx-detail fx-reveal" style={d(0.12)}>
              {(street || place) && (
                <div><small>Find us</small><span>{street || place}</span><br /><a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${street} ${i.country ?? ''}`.trim())}`} target="_blank" rel="noopener noreferrer">Open in Google Maps</a></div>
              )}
              {i.email && <div><small>Email</small><a href={`mailto:${i.email}`}>{i.email}</a></div>}
              {callable && <div><small>Phone and WhatsApp</small><span>{[spaced(i.phone), intl(i.phone2).length >= 10 ? spaced(i.phone2) : ''].filter(Boolean).join('  ·  ')}</span></div>}
            </div>
          </div>
        </section>
      </main>

      <footer className="fx-foot">
        <div className="fx-foot-in">
          <span>© {new Date().getFullYear()} {name}.{place ? ` ${place}.` : ''}</span>
          <Link to={staff.to}>{staff.label}</Link>
        </div>
      </footer>
    </div>
  )
}
