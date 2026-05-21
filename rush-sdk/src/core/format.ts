import { EncodingConfig, RushRequest, FormatIssue } from '../types';

interface EncodingDetectionResult {
  encoding: string;
  confidence: number;
  originalData: any;
}

export class FormatHandler {
  private config: EncodingConfig;
  private textEncoder: TextEncoder;
  private textDecoder: TextDecoder;

  constructor(config?: Partial<EncodingConfig>) {
    this.config = {
      defaultEncoding: 'UTF-8',
      fallbackEncodings: ['GBK', 'GB2312', 'BIG5', 'ISO-8859-1'],
      autoDetect: true,
      strictMode: true,
      normalization: 'NFC',
      ...config,
    };
    this.textEncoder = new TextEncoder();
    this.textDecoder = new TextDecoder();
  }

  public async prepareRequest(config: RushRequest): Promise<RushRequest> {
    let processedConfig = { ...config };

    if (processedConfig.data) {
      processedConfig.data = await this.normalizeData(processedConfig.data);
    }

    if (processedConfig.params) {
      processedConfig.params = await this.sanitizeParams(processedConfig.params);
    }

    if (processedConfig.headers) {
      processedConfig.headers = await this.normalizeHeaders(processedConfig.headers);
    }

    return processedConfig;
  }

  public async normalizeData(data: any): Promise<any> {
    if (typeof data === 'string') {
      return this.normalizeString(data);
    }

    if (Array.isArray(data)) {
      return Promise.all(data.map(item => this.normalizeData(item)));
    }

    if (data && typeof data === 'object') {
      const normalized: any = {};
      for (const [key, value] of Object.entries(data)) {
        const normalizedKey = this.normalizeString(key);
        normalized[normalizedKey] = await this.normalizeData(value);
      }
      return normalized;
    }

    return data;
  }

  private normalizeString(str: string): string {
    let normalized = str;

    if (this.config.normalization) {
      if (typeof (str as any).normalize === 'function') {
        normalized = (str as string).normalize(this.config.normalization);
      }
    }

    normalized = this.fixCommonEncodingIssues(normalized);

    return normalized;
  }

  private fixCommonEncodingIssues(str: string): string {
    const commonIssues: [RegExp, string][] = [
      [/[\u2018\u2019]/g, "'"],
      [/[\u201C\u201D]/g, '"'],
      [/[\u2013\u2014]/g, '-'],
      [/[\u2026]/g, '...'],
      [/[\u00A0]/g, ' '],
      [/[\u200B-\u200F]/g, ''],
      [/[\uFEFF]/g, ''],
    ];

    for (const [pattern, replacement] of commonIssues) {
      str = str.replace(pattern, replacement);
    }

    return str;
  }

  public async sanitizeParams(params: Record<string, any>): Promise<Record<string, any>> {
    const sanitized: Record<string, any> = {};

    for (const [key, value] of Object.entries(params)) {
      const sanitizedKey = this.sanitizeKey(key);
      
      if (typeof value === 'string') {
        sanitized[sanitizedKey] = this.sanitizeValue(value);
      } else if (Array.isArray(value)) {
        sanitized[sanitizedKey] = value.map(v => 
          typeof v === 'string' ? this.sanitizeValue(v) : v
        );
      } else {
        sanitized[sanitizedKey] = value;
      }
    }

    return sanitized;
  }

  private sanitizeKey(key: string): string {
    return key.replace(/[<>'"`;]/g, '');
  }

  private sanitizeValue(value: string): string {
    let sanitized = value;
    
    sanitized = sanitized.replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '');
    sanitized = sanitized.replace(/javascript:/gi, '');
    sanitized = sanitized.replace(/on\w+\s*=/gi, '');
    
    return sanitized;
  }

  private async normalizeHeaders(headers: Record<string, string>): Promise<Record<string, string>> {
    const normalized: Record<string, string> = {};

    for (const [key, value] of Object.entries(headers)) {
      const normalizedKey = key.toLowerCase().replace(/\s+/g, '-');
      const normalizedValue = this.normalizeString(value);
      normalized[normalizedKey] = normalizedValue;
    }

    return normalized;
  }

  public async detectAndFixEncoding(data: any): Promise<EncodingDetectionResult> {
    if (typeof data !== 'string') {
      return {
        encoding: this.config.defaultEncoding,
        confidence: 1,
        originalData: data,
      };
    }

    if (this.isValidUTF8(data)) {
      return {
        encoding: 'UTF-8',
        confidence: 1,
        originalData: this.normalizeString(data),
      };
    }

    for (const encoding of this.config.fallbackEncodings) {
      try {
        const fixed = await this.convertEncoding(data, encoding, this.config.defaultEncoding);
        if (this.isValidUTF8(fixed)) {
          return {
            encoding,
            confidence: 0.8,
            originalData: this.normalizeString(fixed),
          };
        }
      } catch (e) {
        continue;
      }
    }

    return {
      encoding: this.config.defaultEncoding,
      confidence: 0.5,
      originalData: this.fixGarbledText(data),
    };
  }

  private isValidUTF8(str: string): boolean {
    try {
      const decoder = new TextDecoder('utf-8', { fatal: true });
      decoder.decode(new TextEncoder().encode(str));
      return true;
    } catch (e) {
      return false;
    }
  }

  private async convertEncoding(
    data: string,
    fromEncoding: string,
    toEncoding: string
  ): Promise<string> {
    const uint8Array = new TextEncoder().encode(data);
    const decoded = new TextDecoder(fromEncoding).decode(uint8Array);
    return new TextEncoder().encode(decoded).toString();
  }

  private fixGarbledText(str: string): string {
    const replacements: [RegExp, string][] = [
      [/Ã¤/g, 'ä'],
      [/Ã¨/g, 'è'],
      [/Ã©/g, 'é'],
      [/Ã¼/g, 'ü'],
      [/Ã¶/g, 'ö'],
      [/Ã¢/g, 'â'],
      [/Ã§/g, 'ç'],
      [/Ã°/g, 'ð'],
      [/Ã¾/g, 'þ'],
      [/Ã¿/g, 'ÿ'],
      [/â€™/g, "'"],
      [/â€œ/g, '"'],
      [/â€/g, '"'],
      [/â€¢/g, '•'],
      [/â€″/g, '"'],
      [/â€³/g, '"'],
      [/Â /g, ''],
      [/\?\?/g, ''],
      [/�/g, ''],
    ];

    let fixed = str;
    for (const [pattern, replacement] of replacements) {
      fixed = fixed.replace(pattern, replacement);
    }

    return fixed;
  }

  public validateFormat(data: any, schema: any): { valid: boolean; issues: FormatIssue[] } {
    const issues: FormatIssue[] = [];

    if (schema.type) {
      const typeValid = this.validateType(data, schema.type);
      if (!typeValid) {
        issues.push({
          type: 'type',
          field: schema.field || 'unknown',
          expected: schema.type,
          received: typeof data,
          message: `Expected type ${schema.type}, got ${typeof data}`,
        });
      }
    }

    if (schema.pattern && typeof data === 'string') {
      if (!schema.pattern.test(data)) {
        issues.push({
          type: 'pattern',
          field: schema.field || 'unknown',
          expected: schema.pattern.toString(),
          received: data,
          message: 'String does not match required pattern',
        });
      }
    }

    if (schema.minLength !== undefined && typeof data === 'string') {
      if (data.length < schema.minLength) {
        issues.push({
          type: 'range',
          field: schema.field || 'unknown',
          expected: schema.minLength,
          received: data.length,
          message: `String length is less than minimum ${schema.minLength}`,
        });
      }
    }

    if (schema.maxLength !== undefined && typeof data === 'string') {
      if (data.length > schema.maxLength) {
        issues.push({
          type: 'range',
          field: schema.field || 'unknown',
          expected: schema.maxLength,
          received: data.length,
          message: `String length exceeds maximum ${schema.maxLength}`,
        });
      }
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  private validateType(value: any, expectedType: string): boolean {
    if (expectedType === 'null') return value === null;
    if (expectedType === 'undefined') return value === undefined;
    if (expectedType === 'array') return Array.isArray(value);
    if (expectedType === 'date') return !isNaN(Date.parse(value));
    return typeof value === expectedType;
  }

  public async parseResponse(data: any): Promise<any> {
    if (typeof data === 'string') {
      const encodingResult = await this.detectAndFixEncoding(data);
      return encodingResult.originalData;
    }

    if (Array.isArray(data)) {
      return Promise.all(data.map(item => this.parseResponse(item)));
    }

    if (data && typeof data === 'object') {
      const parsed: any = {};
      for (const [key, value] of Object.entries(data)) {
        parsed[key] = await this.parseResponse(value);
      }
      return parsed;
    }

    return data;
  }

  public updateConfig(config: Partial<EncodingConfig>): void {
    this.config = { ...this.config, ...config };
  }

  public getConfig(): EncodingConfig {
    return { ...this.config };
  }
}
