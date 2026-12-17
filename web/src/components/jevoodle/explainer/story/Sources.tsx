import Link from 'next/link'
import answers from '../data/answers.json'
export function Sources() {
  const [very, fairly, unsure] = answers.measured.groups
  return (
    <details className="st-sources">
      <summary className="typ-h6">Where these numbers come from</summary>
      <ul className="typ-small">
        <li>
          Every answer from Jev on this page is real. We recorded them on
          December 10 and 14, 2026, with the model jev-1.14.0. The chatbot’s
          reply, the poem, the “Why?” exchange and the lines in plain words are
          ours.
        </li>
        <li>
          We picked the 16 doodles around the line from 40 we had asked Jev
          about, to show easy ones and tricky ones.
        </li>
        <li>
          0.11 seconds is the middle of 500 requests sent from our computer. One
          in ten took longer than 0.22 seconds.
        </li>
        <li>
          27,000 guesses for $1: one guess reads about 880 tokens, small pieces
          of text or picture. TypeSafe charges $0.042 per million tokens read,
          and nothing for the answers.{' '}
          <Link href="https://typesafe.ai/pricing">TypeSafe’s pricing</Link>
        </li>
        <li>
          4 out of 5: Jev named 399 of 500 finished doodles, with 50 words to
          choose from. With only 60% of each doodle drawn, it named 200 of 500.
        </li>
        <li>
          How sure, how right: the same {answers.measured.finished.of} finished
          doodles, grouped by how sure Jev was of its best guess. Very sure is
          80% or more (right on {very.right} of {very.of}), fairly sure is 50 to
          80% ({fairly.right} of {fairly.of}), not sure is less than half (
          {unsure.right} of {unsure.of}). On doodles only 60% drawn it was too
          sure of itself: 55% sure on average and right 40% of the time. When
          very sure, it was right on 91 of 120.
        </li>
        <li>
          Counting: 24 pictures with 5 to 13 dots. Right on all 15 with up to
          ten, and on 3 of the 9 with more.
        </li>
        <li>
          TypeSafe has its own names for the four kinds of question: Choice
          (which one), Noul (yes or no), Score (how much) and Box (where).{' '}
          <Link href="https://docs.typesafe.ai/primitives">Question types</Link>
        </li>
        <li>
          What Jev is, how it’s trained and what it’s bad at: TypeSafe’s
          documentation.{' '}
          <Link href="https://docs.typesafe.ai/concepts/system-one">
            System One
          </Link>
          ,{' '}
          <Link href="https://docs.typesafe.ai/introduction/machine-learning-primer">
            AI primer
          </Link>
          ,{' '}
          <Link href="https://docs.typesafe.ai/model-jaggedness">
            Model limits
          </Link>
        </li>
        <li>
          <Link href="https://docs.typesafe.ai/images">Pictures</Link>, and
          asking where something is, are early features. TypeSafe doesn’t call
          them ready for production yet.
        </li>
        <li>
          “Jev makes judgments, code makes decisions” is from{' '}
          <Link href="https://typesafe.ai/blog/dont-call-it-a-decision-model">
            TypeSafe’s blog
          </Link>
          , November 3, 2026.
        </li>
      </ul>
    </details>
  )
}
