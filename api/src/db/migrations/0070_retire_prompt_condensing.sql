CREATE TABLE text_defaults (
  scope         TEXT PRIMARY KEY CHECK (scope IN (
    'default', 'enhance', 'motion', 'ai-fill', 'brainstorm', 'storytelling',
    'story-segments', 'infer', 'rescue', 'list-draft', 'template-draft', 'caption'
  )),
  text_model_id TEXT NOT NULL REFERENCES text_models(id) ON DELETE CASCADE,
  updated_at    INTEGER NOT NULL,
  effort        TEXT CHECK (
    effort IS NULL OR effort IN ('none','minimal','low','medium','high','xhigh','max')
  )
);
CREATE TABLE user_text_models (
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  task          TEXT NOT NULL CHECK (task IN (
    'enhance', 'motion', 'ai-fill', 'brainstorm', 'storytelling',
    'story-segments', 'infer', 'rescue', 'list-draft', 'template-draft'
  )),
  text_model_id TEXT NOT NULL REFERENCES text_models(id) ON DELETE CASCADE,
  effort        TEXT CHECK (effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max')),
  updated_at    INTEGER NOT NULL,
  PRIMARY KEY (user_id, task)
);

CREATE INDEX idx_user_text_models_model ON user_text_models(text_model_id);
