import { Extras } from "@/components/Extras";
import { Glide } from "@/components/Glide";
import { Intro } from "@/components/intro/Intro";
import { Logo } from "@/components/Logo";
import { ClaudeMark, Mark } from "@/components/marks";
import { MotionBar } from "@/components/MotionBar";
import { ParkPanel } from "@/components/park/ParkPanel";
import { Rule } from "@/components/Rule";
import { Streak } from "@/components/Streak";
import { experience, hackathons, hero, projects, site } from "@/content/site";

const out = { target: "_blank", rel: "noreferrer" } as const;
const link = "underline decoration-1 underline-offset-4 transition-[text-underline-offset] duration-200 hover:underline-offset-2";

function Section({ id, title, first, children }: { id: string; title: string; first?: boolean; children: React.ReactNode }) {
  return (
    <section id={id} data-block={id} aria-labelledby={`${id}-title`} className={`scroll-mt-8 lg:pt-28 ${first ? "pt-6" : "pt-[72px]"}`}>
      {/* On phones the park strip above the first section already ends in a line. */}
      <div className={first ? "max-lg:hidden" : undefined}>
        <Rule />
      </div>
      <h2 id={`${id}-title`} data-role="title" className="pt-4 font-mono text-[13px] text-dim">
        {title}
      </h2>
      {children}
    </section>
  );
}

export default function Page() {
  return (
    <>
      <Intro />
      <Glide />
      <div data-page>
        <MotionBar />
        <div className="mx-auto w-full max-w-[1240px] px-5 sm:px-10">
          <header data-block="header" className="relative z-10 flex h-[88px] items-center justify-between">
            <Logo />
            <nav aria-label="Sections" className="flex gap-5 text-[15px] sm:gap-7">
              {["projects", "about", "contact"].map((s) => (
                <a key={s} href={`#${s}`} className={link} data-role="nav">
                  {s}
                </a>
              ))}
            </nav>
          </header>

          <div className="lg:grid lg:grid-cols-[minmax(0,600px)_minmax(0,1fr)] lg:gap-x-16">
            <main className="min-w-0 pb-28 lg:col-start-1 lg:row-start-1 lg:pb-[30vh]">
              <section data-block="hero" className="pt-14 pb-10 lg:flex lg:min-h-[calc(100svh-88px-var(--bar,0px))] lg:flex-col lg:justify-center lg:pt-0 lg:pb-24">
                <h1 data-role="name" className="-ml-[0.04em] text-[clamp(44px,12.4vw,76px)] leading-[0.98] font-semibold tracking-[-0.05em]">
                  Jacob
                  <br />
                  Silberberg
                </h1>
                <div className="mt-8 max-w-[46ch] space-y-4 text-[18px] leading-[1.55]">
                  {hero.map((p) => (
                    <p key={p} className="text-pretty">
                      {p}
                    </p>
                  ))}
                </div>
              </section>

              <ParkPanel where="strip" />

              <Section id="projects" title="projects" first>
                <ul className="mt-6">
                  {projects.map((w) => {
                    const row = (
                      <>
                        <span data-role="row" className="w-[104px] shrink-0 text-[18px] font-medium tracking-[-0.01em]">
                          {w.name}
                        </span>{" "}
                        <span className="text-[16px] leading-[1.5] text-balance text-dim transition-colors duration-150 group-hover:text-black max-sm:col-span-2">{w.line}</span>
                        {w.href && (
                          <span
                            aria-hidden="true"
                            className="ml-auto font-mono text-[13px] text-dim transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-black max-sm:col-start-2 max-sm:row-start-1"
                          >
                            ↗
                          </span>
                        )}
                      </>
                    );
                    const shape = "group -mx-2 grid grid-cols-[1fr_auto] items-baseline px-2 py-[11px] sm:flex sm:gap-x-4";
                    return (
                      <li key={w.name}>
                        {w.href ? (
                          <a href={w.href} {...out} className={shape}>
                            {row}
                          </a>
                        ) : (
                          <div className={shape}>{row}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-7 text-[16px] leading-[1.5]">
                  more cool stuff{" "}
                  <a href={site.github} {...out} className={link}>
                    on my github
                  </a>
                </p>
              </Section>

              <Section id="hackathons" title="hackathons">
                <ul className="mt-7 space-y-11">
                  {hackathons.map((h) => (
                    <li key={h.name}>
                      <div className="flex items-baseline justify-between gap-4">
                        <h3 data-role="row" className="text-[18px] font-medium tracking-[-0.01em]">
                          {h.href ? (
                            <a href={h.href} {...out} className={link}>
                              {h.name}
                            </a>
                          ) : (
                            h.name
                          )}
                        </h3>
                        <span className="font-mono text-[13px] whitespace-nowrap">{h.result}</span>
                      </div>
                      <p className="mt-1.5 max-w-[54ch] text-[16px] leading-[1.55] text-pretty text-dim">{h.line}</p>
                      <a href={h.eventHref} {...out} className="group mt-3.5 inline-flex items-center gap-2.5 font-mono text-[13px] leading-[1.5]">
                        <Mark name={h.mark} className="size-[18px] shrink-0" />
                        <span className="underline decoration-transparent decoration-1 underline-offset-4 transition-colors group-hover:decoration-black">
                          {h.event}, <span className="whitespace-nowrap">{h.date}</span>
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </Section>

              <Section id="about" title="experience">
                <table className="mt-5 w-full text-left text-[16px] leading-[1.5]">
                  <thead className="sr-only" data-matter-skip>
                    <tr>
                      <th scope="col">Years</th>
                      <th scope="col">Company</th>
                      <th scope="col">Role</th>
                    </tr>
                  </thead>
                  <tbody>
                    {experience.map((e) => (
                      <tr key={e.company} className="align-baseline max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-baseline max-sm:py-2.5">
                        <td
                          data-role="date"
                          className="w-[168px] py-2 font-mono text-[13px] whitespace-nowrap text-dim max-sm:col-start-2 max-sm:row-start-1 max-sm:w-auto max-sm:py-0"
                        >
                          {e.years}
                        </td>
                        <td
                          data-role="row"
                          className="w-[132px] py-2 text-[18px] font-medium tracking-[-0.01em] max-sm:col-start-1 max-sm:row-start-1 max-sm:py-0"
                        >
                          {e.company}
                        </td>
                        <td className="py-2 text-dim max-sm:col-span-2 max-sm:py-0">{e.role}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p
                  data-role="streak"
                  data-pic="box"
                  className="mt-10 inline-flex items-center gap-2.5 bg-claude py-2 pr-3.5 pl-3 font-mono text-[14px] leading-[1.4] text-black"
                >
                  <ClaudeMark className="size-[17px] shrink-0" />
                  <span>
                    claude code streak: <Streak /> days
                  </span>
                </p>
              </Section>

              <Section id="offscreen" title="off screen">
                <p className="mt-6 text-[18px] leading-[1.55] text-balance">what i do when the laptop&apos;s shut. they work here too.</p>
                <Extras />
              </Section>

              <Section id="contact" title="contact">
                <ul className="mt-6 space-y-2.5 text-[18px] leading-[1.5]">
                  <li>
                    <a href={`mailto:${site.email}`} className={link}>
                      {site.email}
                    </a>
                  </li>
                  <li>
                    <a href={site.github} {...out} className={link}>
                      github
                    </a>
                  </li>
                  <li>
                    <a href={site.x.url} {...out} className={link}>
                      {site.x.handle}
                    </a>{" "}
                    on x
                  </li>
                </ul>
              </Section>
            </main>

            <ParkPanel where="side" />
          </div>
        </div>
      </div>
    </>
  );
}
