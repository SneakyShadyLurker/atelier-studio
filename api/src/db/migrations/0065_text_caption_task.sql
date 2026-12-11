CREATE TABLE text_defaults (
  scope         TEXT PRIMARY KEY CHECK (scope IN (
    'default', 'enhance', 'motion', 'ai-fill', 'brainstorm', 'condense', 'storytelling',
    'story-segments', 'infer', 'rescue', 'list-draft', 'template-draft', 'caption'
  )),
  text_model_id TEXT NOT NULL REFERENCES text_models(id) ON DELETE CASCADE,
  updated_at    INTEGER NOT NULL,
  effort        TEXT CHECK (
    effort IS NULL OR effort IN ('none','minimal','low','medium','high','xhigh','max')
  )
);
