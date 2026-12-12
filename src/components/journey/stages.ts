// The look of each stop on the planning journey: its colour, the paper its
// opening banner is drawn on, and the few words that say what the student
// decides there.
//
// The class names are written out in full (never assembled from parts) so
// that Tailwind can see them.

export type StageId =
  | "question"
  | "literature"
  | "design"
  | "participants"
  | "definitions"
  | "sampleSize"
  | "analysis"
  | "review";

export interface Stage {
  id: StageId;
  /** Sets the stage colours on a wrapper (globals.css). */
  theme: string;
  /** Texture behind the opening banner (globals.css). */
  paper: string;
  /** What is decided at this stop, as an instruction. */
  tagline: string;
  /** Heading of the sketch that is drawn from the student's answers. */
  sketch: string;
  /** One line under that heading, saying what the sketch shows. */
  sketchHint: string;
}

export const STAGES: Record<StageId, Stage> = {
  question: {
    id: "question",
    theme: "stage-question",
    paper: "paper-bearing",
    tagline: "Set the direction",
    sketch: "Your question, assembled",
    sketchHint: "Each block fills in as you answer. Select a block to go to its question.",
  },
  literature: {
    id: "literature",
    theme: "stage-literature",
    paper: "paper-ruled",
    tagline: "Survey what is known",
    sketch: "Your evidence shelf",
    sketchHint: "Where you searched, what you found, and the gap your study fills.",
  },
  design: {
    id: "design",
    theme: "stage-design",
    paper: "paper-blueprint",
    tagline: "Choose the route",
    sketch: "Your study, drawn",
    sketchHint: "The design you have chosen, as a diagram.",
  },
  participants: {
    id: "participants",
    theme: "stage-participants",
    paper: "paper-crowd",
    tagline: "Decide who takes part",
    sketch: "From population to participants",
    sketchHint: "The path a person takes from your setting into the study.",
  },
  definitions: {
    id: "definitions",
    theme: "stage-definitions",
    paper: "paper-ticks",
    tagline: "Decide what to measure",
    sketch: "Your variables, mapped",
    sketchHint: "What you compare, what you measure, and what could distort the link.",
  },
  sampleSize: {
    id: "sampleSize",
    theme: "stage-sampleSize",
    paper: "paper-tally",
    tagline: "Work out how many",
    sketch: "How many, at a glance",
    sketchHint: "The calculation, the number it gives, and whether you can reach it.",
  },
  analysis: {
    id: "analysis",
    theme: "stage-analysis",
    paper: "paper-graph",
    tagline: "Plan the analysis",
    sketch: "From data to answer",
    sketchHint: "Who is analysed, how, and what you will report.",
  },
  review: {
    id: "review",
    theme: "stage-review",
    paper: "",
    tagline: "Arrive with a protocol",
    sketch: "Your route so far",
    sketchHint: "What each section says, as the AI will read it.",
  },
};

const ORDER: StageId[] = [
  "question",
  "literature",
  "design",
  "participants",
  "definitions",
  "sampleSize",
  "analysis",
  "review",
];

/** The stage for a step id; an unknown id is drawn as the final stop. */
export function stageOf(id: string): Stage {
  return (ORDER as string[]).includes(id) ? STAGES[id as StageId] : STAGES.review;
}

// Where the usual heading would describe a picture other than the one drawn
// for this kind of study. Keyed by stage and design family ("none" before a
// design is chosen).
const SKETCH_WORDING: Record<string, Pick<Stage, "sketch" | "sketchHint">> = {
  "design/none": { sketch: "Your study, drawn", sketchHint: "Choose a design and it is drawn here." },
  "participants/review": {
    sketch: "From records to included studies",
    sketchHint: "Which studies the review takes in.",
  },
  "definitions/qualitative": {
    sketch: "Your topics, laid out",
    sketchHint: "What the interviews or focus groups will explore.",
  },
  "definitions/diagnostic": {
    sketch: "Your test, mapped",
    sketchHint: "The test, what it should detect, and what it is judged against.",
  },
  "definitions/prediction": {
    sketch: "Your variables, mapped",
    sketchHint: "What goes into the model, and what it should predict.",
  },
  "analysis/qualitative": {
    sketch: "From data to findings",
    sketchHint: "How the material is analysed, and what keeps the findings trustworthy.",
  },
  "analysis/review": {
    sketch: "From studies to answer",
    sketchHint: "How the studies are brought together, and what you will report.",
  },
};

/** The stage with its sketch headed for the kind of study being planned. */
export function stageFor(id: string, family: string | null): Stage {
  const stage = stageOf(id);
  const worded = SKETCH_WORDING[`${stage.id}/${family ?? "none"}`];
  return worded ? { ...stage, ...worded } : stage;
}
