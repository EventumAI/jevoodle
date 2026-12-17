'use client'
import { useRef } from 'react'
import { Figure } from '../shared'
import { answers, percent, usePlayOnce } from './parts'

export function Sure() {
  const ref = useRef<HTMLDivElement>(null)
  const { elapsed } = usePlayOnce(ref, 1600)
  const groups = answers.measured.groups
  return (
    <div ref={ref}>
      <Figure
        id="sure"
        alt={`On ${answers.measured.finished.of} finished doodles, each pair compares Jev’s average confidence with how often it was right. ${groups.map((g) => `${g.label}: ${percent(g.sure)} sure on average, right ${percent(g.right / g.of)} of the time (${g.right} of ${g.of})`).join('. ')}.`}
      >
        <div className="st-sure-legend typ-small">
          <span>
            <i className="st-swatch st-ash" />
            How sure Jev was, on average
          </span>
          <span>
            <i className="st-swatch" />
            How often it was right
          </span>
        </div>
        <div className="st-sure-rows">
          {groups.map((group) => (
            <div className="st-sure-row" key={group.label}>
              <p className="typ-h6">{group.label}</p>
              <div className="st-sure-pair">
                {[group.sure, group.right / group.of].map((p, i) => (
                  <div className="st-sure-bar" key={i}>
                    <span
                      className={i ? 'st-sure-fill' : 'st-sure-fill st-ash'}
                      style={{
                        transform: `scaleX(${elapsed > (i ? 750 : 0) ? p : 0})`,
                      }}
                    />
                    <span
                      className="typ-small st-sure-percent"
                      style={{ left: `${p * 100}%` }}
                    >
                      {percent(p)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <p className="typ-h6">
          On finished doodles the two bars stay close: {percent(groups[0].sure)}{' '}
          sure meant right nearly every time, {percent(groups[2].sure)} meant
          about one time in three. On unfinished ones, Jev was too sure of
          itself.
        </p>
      </Figure>
    </div>
  )
}
