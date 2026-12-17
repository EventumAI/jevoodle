import { Reveal } from '../shared'
import { Heading } from './parts'
import { Flash } from './Flash'
import { Lanes } from './Lanes'
import { InOut } from './InOut'
import { Which } from './Which'
import { YesNo } from './YesNo'
import { HowMuch } from './HowMuch'
import { Where } from './Where'
import { Chatbot } from './Chatbot'
import { Comparison } from './Comparison'
import { Line } from './Line'
import { Sure } from './Sure'
import { Poem } from './Poem'
import { Why } from './Why'
import { Dots } from './Dots'
import { Miss } from './Miss'
import { Game } from './Game'
import { Facts } from './Facts'
export function StorySections() {
  return (
    <>
      <section className="st-section">
        <div className="st-split">
          <Reveal>
            <Heading
              number={1}
              eyebrow="What is Jev?"
              title="Quick! What’s this?"
            >
              <p className="typ-large">
                Jev is an AI designed for the kind of judgment a knowledgeable
                person makes in a second. The easiest way to get the idea is to
                make one yourself. Tap the button, and a doodle will flash up
                for about a tenth of a second.
              </p>
            </Heading>
          </Reveal>
          <Flash />
        </div>
        <div className="st-system-row st-second-row">
          <div className="st-copy">
            <h3 className="typ-h4">You just used System 1.</h3>
            <p className="typ-large">
              In <em>Thinking, Fast and Slow</em>, Daniel Kahneman describes two
              kinds of thinking. System 1 is fast: you look, and you know.
              System 2 is slow: you work through it step by step.
            </p>
            <p className="typ-large">
              Jev is built for the fast kind. That’s why TypeSafe, the company
              behind it, calls it a System One model. A typical answer takes
              0.11 seconds, about as long as that flash.
            </p>
          </div>
          <Lanes />
        </div>
      </section>
      <section className="st-section">
        <Heading
          number={2}
          eyebrow="In and out"
          title="What goes in, what comes out"
        >
          <p className="typ-large">
            Show Jev something. Ask a question and list the answers it can
            choose from. It gives every answer a number.
          </p>
        </Heading>
        <InOut />
        <p className="typ-large st-after">
          The four numbers add up to 100%. The bigger the number, the surer Jev
          is. You can show it words, a picture or data from an app. Sound and
          video don’t work yet.
        </p>
      </section>
      <section className="st-section">
        <Heading
          number={3}
          eyebrow="The questions"
          title="Four kinds of question"
        >
          <p className="typ-large">
            That was a “Which one?” question. There are three more kinds, and
            each answers in its own way.
          </p>
        </Heading>
        <div className="st-questions">
          <Which />
          <YesNo />
          <HowMuch />
          <Where />
        </div>
        <div className="st-copy st-after">
          <p className="typ-large">
            All four cards use the same Jev. A typical spam filter learns one
            job from thousands of examples, and spam is all it knows. We never
            trained Jev for cats, spam or angry customers. We just asked.
          </p>
          <p className="typ-large">
            How does it know about them, then? Like ChatGPT, it started out as a
            language model that had already learned from a huge amount of text.
          </p>
        </div>
      </section>
      <section className="st-section">
        <Heading
          number={4}
          eyebrow="Next to a chatbot"
          title="Isn’t that like ChatGPT?"
        >
          <p className="typ-large">
            They start out alike, then train for different jobs. ChatGPT writes
            you an answer, word by word. Jev doesn’t write. It goes straight to
            the numbers.
          </p>
        </Heading>
        <Chatbot />
        <Comparison />
      </section>
      <section className="st-section">
        <Heading
          number={5}
          eyebrow="How sure is sure?"
          title="Where would you draw the line?"
        >
          <p className="typ-large">
            We showed Jev 16 doodles. Half are cats, and some of the others are
            tricky on purpose. For each one we asked: is this a drawing of a
            cat? The further right it sits, the surer Jev was.
          </p>
          <p className="typ-large">
            Jev stops at the number. Whoever builds the app picks the line, and
            everything past it counts as a cat. Drag it and see.
          </p>
        </Heading>
        <Line />
        <p className="typ-large st-after">
          Set it low and other animals sneak in. Set it high and real cats get
          left out. The people who build the app choose, and write the line into
          its code. As TypeSafe puts it: “Jev makes judgments, code makes
          decisions.”
        </p>
        <div className="st-split st-second-row">
          <div className="st-copy">
            <h3 className="typ-h4">Can you trust the number?</h3>
            <p className="typ-large">
              We gave Jev 500 finished doodles and 50 words to choose from. Then
              we compared how sure it was with how often it was right.
            </p>
          </div>
          <Sure />
        </div>
      </section>
      <section className="st-section st-dark">
        <Heading number={6} eyebrow="What it isn’t" title="What Jev is not" />
        <div className="st-limits">
          <div className="st-limit">
            <Why />
            <h3 className="typ-h5">Not able to explain itself</h3>
            <p className="typ-large">
              It gives you a number, never the reason behind it. If you need the
              why, ask a different kind of AI.
            </p>
          </div>
          <div className="st-limit">
            <Dots />
            <h3 className="typ-h5">Not great at counting</h3>
            <p className="typ-large">
              In our test Jev was right every time up to ten dots, then it
              started to slip. Could you tell at a glance?
            </p>
          </div>
          <div className="st-limit">
            <Miss />
            <h3 className="typ-h5">Not always right</h3>
            <p className="typ-large">
              This is a cat. Jev went for rabbit, but it was only 57% sure. The
              number is there to warn you.
            </p>
          </div>
          <div className="st-limit">
            <Poem />
            <h3 className="typ-h5">Not a poet</h3>
            <p className="typ-large">No poems, no jokes, no small talk.</p>
          </div>
        </div>
      </section>
      <section className="st-section">
        <Heading
          number={7}
          eyebrow="In Jevoodle"
          title="So that’s how Jevoodle works"
        >
          <p className="typ-large">
            Every game uses a list of 50 words. While you draw, it keeps asking
            Jev: which one is this?
          </p>
        </Heading>
        <Game />
        <p className="typ-large st-after">
          A half-finished doodle can fool Jev, so one lucky guess isn’t enough
          to win.
        </p>
        <div className="st-facts-wrap">
          <Facts />
        </div>
      </section>
    </>
  )
}
