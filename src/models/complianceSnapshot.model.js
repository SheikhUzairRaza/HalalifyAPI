import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/db.js';

export class ComplianceSnapshot extends Model {}

ComplianceSnapshot.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    run_id: {
      type: DataTypes.UUID,
      allowNull: false,
    },
    stock_id: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: 'stocks', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    strictness_mode: {
      type: DataTypes.ENUM('standard', 'strict'),
      allowNull: false,
      defaultValue: 'standard',
    },
    verdict: {
      type: DataTypes.ENUM('compliant', 'non_compliant', 'insufficient_data'),
      allowNull: false,
    },
    checks_json: {
      type: DataTypes.JSON,
      allowNull: false,
    },
    debt_to_assets: {
      type: DataTypes.DECIMAL(8, 4),
      allowNull: true,
    },
    debt_limit: {
      type: DataTypes.DECIMAL(8, 4),
      allowNull: true,
    },
    sector_used: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    reason: {
      type: DataTypes.TEXT,
      allowNull: false,
    },
    financial_data_date: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    checked_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    modelName: 'ComplianceSnapshot',
    tableName: 'compliance_snapshots',
    timestamps: true,
    underscored: true,
  }
);

export default ComplianceSnapshot;
