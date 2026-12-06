'use strict';

const NAME = 'github_read';
const DESCRIPTION = 'Read issues and pull requests in the GitHub repository assigned to this teammate. List by state and page, or pass an item number to read its description.';
const REPO = /^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d._-]{1,100}$/i;

function repositoryOf(input) {
  const repo = typeof input === 'string' ? input.trim() : '';
  return REPO.test(repo) && !/\/(?:\.|\.\.)$/.test(repo) ? repo : '';
}

function schema(z) {
  return {
    kind: z.enum(['issues', 'pulls']).describe('Which kind of item to read.'),
    number: z.number().int().positive().max(2147483647).optional().describe('Read one item by number. Omit to list items.'),
    state: z.enum(['open', 'closed', 'all']).optional().describe('Filter a list by state. Defaults to open.'),
    page: z.number().int().positive().max(1000).optional().describe('List page. Defaults to one.'),
  };
}

function githubTool(name) {
  return typeof name === 'string' && /^(?:mcp__(?:preview|conn)__|conn-|conn_)?github_read$/.test(name);
}

module.exports = { NAME, DESCRIPTION, repositoryOf, schema, githubTool };
