

export const MOTION = {
  
  durations: {
    fast: 250,
    base: 500,
    hero: 600,
    heading: 400,
    
    wipeSec: 0.5,
    
    statCountSec: 1.6,
    
    statHighlightCycleSec: 3.0,
    
    statHighlightFadeMs: 300,
    
    swapSec: 0.4,
    
    barFadeSec: 0.32,
    
    microSec: 0.18,
  },
  
  stagger: {
    tight: 50,
    base: 70,
    loose: 110,
  },
  
  ease: {
    
    out: 'cubic-bezier(0.16, 1, 0.3, 1)',
    
    outArr: [0.16, 1, 0.3, 1] as [number, number, number, number],
    
    in: 'cubic-bezier(0.7, 0, 0.84, 0)',
    
    inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
    
    wipe: 'cubic-bezier(0.76, 0, 0.24, 1)',
  },
  
  offset: {
    none: 0,
    soft: 16,
    base: 24,
  },
  
  observer: {
    threshold: 0,
    rootMargin: '0px 0px 15% 0px',
  },
  
  section: {
    
    captionDelaySec: 0,
    
    titleDelaySec: 0.1,
    
    titleLineStaggerSec: 0.05,
    
    delayChildrenSec: 0.3,
    
    staggerChildrenSec: 0.08,
    
    fadeDurationSec: 0.8,
    
    fadeEase: [0.22, 1, 0.36, 1] as [number, number, number, number],
    
    viewportMargin: '15%',
    
    descriptionDelayMs: 200,
    bodyDelayMs: 350,
  },
  
  gsap: {
    headingEase: 'power3.out',
  },
} as const
