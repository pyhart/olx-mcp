import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { zodToJsonSchema } from 'zod-to-json-schema';

import { ToolRegistry } from './tool-registry.js';
import { SearchListingsTool } from '../tools/search/search-listings.tool.js';
import { GetListingDetailsTool } from '../tools/listing/get-listing-details.tool.js';
import { OlxScraperFactory } from '../scrapers/olx/scraper.factory.js';

export interface ServerConfig {
  readonly name: string;
  readonly version: string;
}

export class OLXMCPServer {
  private readonly registry = new ToolRegistry();
  private readonly server: Server;
  private scraperFactory?: OlxScraperFactory | undefined;

  constructor(config: ServerConfig) {
    this.server = new Server(
      {
        name: config.name,
        version: config.version,
      },
      {
        capabilities: {
          tools: {},
        },
      }
    );

    this.setupHandlers();
  }

  async initialize(): Promise<void> {
    // Create scraper factory
    this.scraperFactory = new OlxScraperFactory();

    // Register tools
    this.registry
      .register(new SearchListingsTool(this.scraperFactory))
      .register(new GetListingDetailsTool(this.scraperFactory));
  }

  private setupHandlers(): void {
    this.server.setRequestHandler(ListToolsRequestSchema, async () => ({
      tools: this.registry.getAllTools().map(tool => ({
        name: tool.name,
        description: tool.description,
        inputSchema: zodToJsonSchema(tool.inputSchema),
      })),
    }));

    this.server.setRequestHandler(CallToolRequestSchema, async (request, { signal }) => {
      const { name, arguments: args } = request.params;

      const tool = this.registry.get(name);
      if (!tool) {
        throw new Error(`Tool not found: ${name}`);
      }

      const result = await tool.execute(args || {}, signal);

      if (!result.success) {
        throw new Error(result.error.message);
      }

      return {
        content: [
          {
            type: 'text' as const,
            text: JSON.stringify(result.data, null, 2),
          },
        ],
      };
    });
  }

  getServer(): Server {
    return this.server;
  }

  async cleanup(): Promise<void> {
    if (this.scraperFactory) {
      this.scraperFactory.clearCache();
      this.scraperFactory = undefined as OlxScraperFactory | undefined;
    }
  }

  async connect(transport: any): Promise<void> {
    await this.server.connect(transport);
  }
}
