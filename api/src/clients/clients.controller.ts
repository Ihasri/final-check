import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ClientRecord,
  ClientsService,
  UpdateClientInput,
} from './clients.service';

const MAX_CLIENT_NAME_LENGTH = 255;

function parseClientId(rawClientId: string): number {
  if (!/^\d+$/.test(rawClientId)) {
    throw new BadRequestException('Client id must be a positive integer.');
  }

  const clientId = Number(rawClientId);
  if (!Number.isSafeInteger(clientId) || clientId <= 0) {
    throw new BadRequestException('Client id must be a positive integer.');
  }

  return clientId;
}

function asJsonObject(requestBody: unknown): Record<string, unknown> {
  if (
    typeof requestBody !== 'object' ||
    requestBody === null ||
    Array.isArray(requestBody)
  ) {
    throw new BadRequestException('Request body must be a JSON object.');
  }

  return requestBody as Record<string, unknown>;
}

function readNonEmptyString(
  rawValue: unknown,
  fieldName: string,
  maxLength?: number,
): { value?: string; error?: string } {
  if (typeof rawValue !== 'string' || rawValue.trim() === '') {
    return { error: `${fieldName} must be a non-empty string.` };
  }

  const trimmedValue = rawValue.trim();
  if (maxLength !== undefined && trimmedValue.length > maxLength) {
    return {
      error: `${fieldName} must be ${maxLength} characters or fewer.`,
    };
  }

  return { value: trimmedValue };
}

@Controller('clients')
export class ClientsController {
  constructor(private readonly clientsService: ClientsService) {}

  @Get()
  async listClients(): Promise<ClientRecord[]> {
    return this.clientsService.listClients();
  }

  @Post()
  async createClient(@Body() requestBody: unknown): Promise<ClientRecord> {
    const clientFields = asJsonObject(requestBody);
    const validationErrors: string[] = [];

    const nameCheck = readNonEmptyString(
      clientFields.name,
      'name',
      MAX_CLIENT_NAME_LENGTH,
    );
    if (nameCheck.error) {
      validationErrors.push(nameCheck.error);
    }

    const rulesCheck = readNonEmptyString(
      clientFields.delivery_rules,
      'delivery_rules',
    );
    if (rulesCheck.error) {
      validationErrors.push(rulesCheck.error);
    }

    if (validationErrors.length > 0) {
      throw new BadRequestException(validationErrors.join(' '));
    }

    return this.clientsService.createClient({
      clientName: nameCheck.value as string,
      deliveryRules: rulesCheck.value as string,
    });
  }

  @Patch(':id')
  async updateClient(
    @Param('id') rawClientId: string,
    @Body() requestBody: unknown,
  ): Promise<ClientRecord> {
    const clientId = parseClientId(rawClientId);
    const clientFields = asJsonObject(requestBody);
    const hasName = Object.prototype.hasOwnProperty.call(clientFields, 'name');
    const hasDeliveryRules = Object.prototype.hasOwnProperty.call(
      clientFields,
      'delivery_rules',
    );

    if (!hasName && !hasDeliveryRules) {
      throw new BadRequestException(
        'Provide at least one field to update: name or delivery_rules.',
      );
    }

    const clientChanges: UpdateClientInput = {};
    const validationErrors: string[] = [];

    if (hasName) {
      const nameCheck = readNonEmptyString(
        clientFields.name,
        'name',
        MAX_CLIENT_NAME_LENGTH,
      );
      if (nameCheck.error) {
        validationErrors.push(nameCheck.error);
      } else {
        clientChanges.clientName = nameCheck.value;
      }
    }

    if (hasDeliveryRules) {
      const rulesCheck = readNonEmptyString(
        clientFields.delivery_rules,
        'delivery_rules',
      );
      if (rulesCheck.error) {
        validationErrors.push(rulesCheck.error);
      } else {
        clientChanges.deliveryRules = rulesCheck.value;
      }
    }

    if (validationErrors.length > 0) {
      throw new BadRequestException(validationErrors.join(' '));
    }

    const updatedClient = await this.clientsService.updateClient(
      clientId,
      clientChanges,
    );
    if (!updatedClient) {
      throw new NotFoundException(`Client ${clientId} not found.`);
    }

    return updatedClient;
  }

  @Delete(':id')
  async deleteClient(
    @Param('id') rawClientId: string,
  ): Promise<{ deleted: true; id: number }> {
    const clientId = parseClientId(rawClientId);
    const wasDeleted = await this.clientsService.deleteClient(clientId);
    if (!wasDeleted) {
      throw new NotFoundException(`Client ${clientId} not found.`);
    }

    return { deleted: true, id: clientId };
  }
}
