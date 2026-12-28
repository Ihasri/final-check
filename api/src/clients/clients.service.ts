import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { clientDbPool } from '../db';

export interface ClientRecord {
  id: number;
  name: string;
  delivery_rules: string;
  created_at: Date;
}

interface ClientRow extends RowDataPacket, ClientRecord {}

export interface CreateClientInput {
  clientName: string;
  deliveryRules: string;
}

export interface UpdateClientInput {
  clientName?: string;
  deliveryRules?: string;
}

@Injectable()
export class ClientsService implements OnModuleDestroy {
  async listClients(): Promise<ClientRecord[]> {
    const [clientRows] = await clientDbPool.query<ClientRow[]>(
      'SELECT id, name, delivery_rules, created_at FROM clients ORDER BY id ASC',
    );
    return clientRows;
  }

  async createClient(newClient: CreateClientInput): Promise<ClientRecord> {
    const [insertResult] = await clientDbPool.execute<ResultSetHeader>(
      'INSERT INTO clients (name, delivery_rules) VALUES (?, ?)',
      [newClient.clientName, newClient.deliveryRules],
    );

    const createdClient = await this.findClientById(insertResult.insertId);
    if (!createdClient) {
      throw new Error(`Inserted client ${insertResult.insertId} could not be read back.`);
    }
    return createdClient;
  }

  async updateClient(
    clientId: number,
    clientChanges: UpdateClientInput,
  ): Promise<ClientRecord | null> {
    const columnAssignments: string[] = [];
    const sqlValues: (string | number)[] = [];

    if (clientChanges.clientName !== undefined) {
      columnAssignments.push('name = ?');
      sqlValues.push(clientChanges.clientName);
    }

    if (clientChanges.deliveryRules !== undefined) {
      columnAssignments.push('delivery_rules = ?');
      sqlValues.push(clientChanges.deliveryRules);
    }

    sqlValues.push(clientId);

    const [updateResult] = await clientDbPool.execute<ResultSetHeader>(
      `UPDATE clients SET ${columnAssignments.join(', ')} WHERE id = ?`,
      sqlValues,
    );

    if (updateResult.affectedRows === 0) {
      return null;
    }

    return this.findClientById(clientId);
  }

  async deleteClient(clientId: number): Promise<boolean> {
    const [deleteResult] = await clientDbPool.execute<ResultSetHeader>(
      'DELETE FROM clients WHERE id = ?',
      [clientId],
    );
    return deleteResult.affectedRows > 0;
  }

  async onModuleDestroy(): Promise<void> {
    await clientDbPool.end();
  }

  private async findClientById(clientId: number): Promise<ClientRecord | null> {
    const [clientRows] = await clientDbPool.query<ClientRow[]>(
      'SELECT id, name, delivery_rules, created_at FROM clients WHERE id = ?',
      [clientId],
    );
    return clientRows[0] ?? null;
  }
}
