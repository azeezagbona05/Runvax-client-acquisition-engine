-- Removes every AI-assistant connection and its activity log. Set MCP_CONNECTIONS=0 first. Nothing else is touched.
DROP TABLE `McpIdempotency`;
DROP TABLE `McpCallLog`;
DROP TABLE `McpToken`;
DROP TABLE `McpConnectionOrg`;
DROP TABLE `McpConnection`;
DROP TABLE `McpClient`;
