// One recording can mix English, Hindi and Marathi. This model switches between them;
// plain language detection would transcribe everything as a single language.
export const MIXED_SPEECH = { speech_models: ['assemblyai-stt-3-7'], language_codes: ['en', 'hi', 'mr'] };
