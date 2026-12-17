'use client'
import Link from 'next/link'
import { createContext, useContext, type ReactNode } from 'react'
import { Replay } from './Replay'
import { Pipeline } from './Pipeline'
import {
  AccuracyFigure,
  ConfidenceFigure,
  CostFigure,
  QuestionFigure,
  RequestCard,
  SafetyFigure,
  SpeedFigure,
  TeachFigure,
  TwinsFigure,
  WinFigure,
} from './Figures'
import {
  Credit,
  DrawnLine,
  Play,
  Reveal,
  Source,
  sources,
  useGamePath,
} from './shared'
import './explainer.css'
import './story/story.css'
import { StorySections } from './story/Story'
import { Sources } from './story/Sources'

export type Option = 'a' | 'b' | 'c'
const OptionContext = createContext<Option>('a')
const names = { a: 'Watch Jev guess', b: 'Under the hood', c: 'Sketchbook' }
function Header({ option }: { option: Option }) {
  const base = useGamePath()
  return (
    <header className="ex-header">
      <div className="ex-brand-row">
        <Link href={base || '/'} className="typ-h5 ex-brand">
          Jevoodle<span>.</span>
        </Link>
        <Play>Play</Play>
      </div>
      <div className="ex-header-bottom">
        <Credit />
        {option !== 'a' && (
          <nav
            aria-label="Page design options"
            className="ex-option-nav typ-tiny"
          >
            {(['a', 'b', 'c'] as const).map((o) => (
              <Link
                key={o}
                href={`${base}/jev${o === 'a' ? '' : `/${o}`}`}
                aria-label={`Option ${o.toUpperCase()}: ${names[o]}${o === 'a' ? ', recommended' : ''}`}
                aria-current={option === o ? 'page' : undefined}
              >
                {o.toUpperCase()}
                <span>{o === 'a' ? ' · Recommended' : ` · ${names[o]}`}</span>
              </Link>
            ))}
          </nav>
        )}
      </div>
    </header>
  )
}
function Intro({ option }: { option: Option }) {
  return (
    <div className="ex-intro">
      <p className="typ-caption">
        {option === 'a' ? 'Meet Jev' : `Meet Jev / ${names[option]}`}
      </p>
      <h1 className="typ-super">
        {option === 'a' ? (
          <>
            A few lines.
            <br />A whole lot of guesses.
          </>
        ) : option === 'b' ? (
          <>
            A drawing goes in.
            <br />
            Probabilities come out.
          </>
        ) : (
          <>
            A little doodle.
            <br />A lot going on.
          </>
        )}
      </h1>
      {option === 'c' && <DrawnLine />}
      <p className="typ-large">
        Jev, TypeSafe’s System One model, powers Jevoodle. Here’s how it works.
      </p>
      {option !== 'a' && (
        <>
          <p className="typ-small">
            A look is one picture of your drawing sent to Jev for a guess.
          </p>
          <Source href={sources.model}>
            TypeSafe&apos;s System One documentation
          </Source>
        </>
      )}
    </div>
  )
}
function Section({
  index,
  title,
  body,
  children,
  className = '',
}: {
  index: string
  title: string
  body?: string
  children: ReactNode
  className?: string
}) {
  const option = useContext(OptionContext)
  return (
    <section className={`ex-section ${className}`}>
      <div className="ex-section-heading">
        <span className="typ-caption ex-section-index">{index}</span>
        <h2 className={option === 'a' ? 'typ-h2' : 'typ-h4'}>{title}</h2>
        <div className="ex-notebook-mark">
          <DrawnLine />
        </div>
        {body && <p className="typ-large">{body}</p>}
      </div>
      <Reveal className="ex-section-art">{children}</Reveal>
    </section>
  )
}
function Closing() {
  const option = useContext(OptionContext)
  return (
    <footer className="ex-closing">
      <div>
        <p className="typ-caption">Your turn</p>
        <h2 className="typ-super">
          Give Jev
          <br />
          something to guess.
        </h2>
        <Play />
        <Credit />
      </div>
      <div className="ex-footer-links typ-small">
        <Link href="https://typesafe.ai">Meet TypeSafe ↗</Link>
        <Link href="https://docs.typesafe.ai">Read the docs ↗</Link>
      </div>
      {option === 'a' && <Sources />}
      <p className="typ-tiny ex-privacy">
        Drawings you make are saved with a random player ID, not your name or
        email. Other players may see them as someone&apos;s drawing twin, and
        anyone with a link you share or a challenge you send can see the
        drawings in it. Your best scores appear on the leaderboards under a
        made-up name. If you change it, everyone can see the new name with your
        scores and Daily drawings.{' '}
        <Link href="https://www.eventum.ai/privacy">Privacy policy</Link>
      </p>
    </footer>
  )
}
function Story() {
  return (
    <>
      <section className="ex-hero">
        <Intro option="a" />
        <Replay plain />
        <p className="typ-small ex-scroll-cue">First, what is Jev? ↓</p>
      </section>
      <StorySections />
    </>
  )
}
function Technical() {
  return (
    <>
      <section className="ex-tech-hero">
        <Intro option="b" />
        <div className="ex-tech-summary">
          <span className="typ-caption">Jevoodle / model</span>
          <strong className="typ-h4">jev-1.14.0</strong>
          <p className="typ-small">
            A sketch is the input.
            <br />
            Typed answers are the output.
          </p>
          <Source>
            Version used in Jevoodle and Eventum&apos;s experiments
          </Source>
        </div>
      </section>
      <Pipeline />
      <Section
        index="01 / The question"
        title="The same question on every look."
      >
        <QuestionFigure />
      </Section>
      <Section index="02 / The wire format" title="A request you can read.">
        <RequestCard />
      </Section>
      <Section index="03 / The recording" title="See the answers change.">
        <Replay />
      </Section>
      <div className="ex-tech-grid">
        <Section index="04 / Latency" title="110 ms, median.">
          <SpeedFigure />
        </Section>
        <Section
          index="05 / Economics"
          title="About 27,000 looks for a dollar."
        >
          <CostFigure />
        </Section>
        <Section
          index="06 / Parallel questions"
          title="Safety shares the look."
        >
          <SafetyFigure />
        </Section>
        <Section index="07 / Accuracy" title="Measure the unfinished too.">
          <AccuracyFigure />
        </Section>
        <Section
          index="08 / Confidence"
          title="Confident answers are usually right."
        >
          <ConfidenceFigure />
        </Section>
        <Section index="09 / Game logic" title="Judgments into game rules.">
          <WinFigure />
        </Section>
        <Section
          index="10 / Examples in context"
          title="Teach without training."
        >
          <TeachFigure />
        </Section>
        <Section index="11 / Retrieval" title="Find a drawing by its answers.">
          <TwinsFigure />
        </Section>
      </div>
    </>
  )
}
function Sketchbook() {
  return (
    <>
      <section className="ex-notebook-hero">
        <Intro option="c" />
        <div className="ex-margin-note typ-h5">
          You bring the pen.
          <br />
          Jev brings the guesses.
          <DrawnLine kind="arrow" />
        </div>
        <Replay />
      </section>
      <div className="ex-notebook-grid">
        <Section
          index="01 / Picture in"
          title="One picture gets the guesses going."
        >
          <QuestionFigure />
        </Section>
        <Section
          index="02 / Guess, guess, got it"
          title="Top answer twice in a row? You win."
        >
          <WinFigure />
        </Section>
        <Section index="03 / Quick looks" title="Keep that pen moving.">
          <SpeedFigure />
        </Section>
        <Section index="04 / Pocket change" title="A dollar goes a long way.">
          <CostFigure />
        </Section>
        <Section index="05 / A little backup" title="The checks come too.">
          <SafetyFigure />
        </Section>
        <Section index="06 / Nobody's perfect" title="A few more lines help.">
          <AccuracyFigure />
        </Section>
        <Section
          index="07 / Sure or unsure?"
          title="Confident answers are usually right."
        >
          <ConfidenceFigure />
        </Section>
        <Section
          index="08 / Name that squiggle"
          title="Three doodles teach a word."
        >
          <TeachFigure />
        </Section>
        <Section index="09 / Find your twin" title="Same sort of scribble.">
          <TwinsFigure />
        </Section>
      </div>
    </>
  )
}
export function Explainer({ option }: { option: Option }) {
  return (
    <OptionContext.Provider value={option}>
      <div className={`ex-page ex-${option}`} data-option={option}>
        <div className="ex-shell">
          <Header option={option} />
          {option === 'a' ? (
            <Story />
          ) : option === 'b' ? (
            <Technical />
          ) : (
            <Sketchbook />
          )}
          <Closing />
        </div>
      </div>
    </OptionContext.Provider>
  )
}
