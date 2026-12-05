'use strict';
/* The embedding models recall can use (phase 5b, section 3.7), shared by the
   worker that runs them and main, which shows them in Settings. Both are the
   8-bit builds and both give 384 dimensions, so the index format does not
   change between them. `mb` is the download, as the hub lists the q8 ONNX
   file plus the tokenizer. */
const MODELS = {
  english: {
    repo: 'Xenova/bge-small-en-v1.5', mb: 34, pooling: 'cls',
    query: 'Represent this sentence for searching relevant passages: ', passage: '',
  },
  multilingual: {
    repo: 'Xenova/multilingual-e5-small', mb: 118, pooling: 'mean',
    query: 'query: ', passage: 'passage: ',
  },
  // Tests only: a deterministic hashing embedder with no download.
  fake: { repo: null, mb: 0, pooling: null, query: '', passage: '' },
};

module.exports = { MODELS };
