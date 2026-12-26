import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/db.js';

export class ComplianceChange extends Model {}

ComplianceChange.init(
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
    previous_snapshot_id: {
      type: DataTypes.UUID,
      allowNull: true,
      references: { model: 'compliance_snapshots', key: 'id' },
      onDelete: 'SET NULL',
      onUpdate: 'CASCADE',
    },
    current_snapshot_id: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: 'compliance_snapshots', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    change_type: {
      type: DataTypes.ENUM('verdict_change', 'close_to_limit', 'data_unavailable'),
      allowNull: false,
    },
    severity: {
      type: DataTypes.ENUM('failed', 'warning', 'compliant', 'data_unavailable'),
      allowNull: false,
    },
    previous_verdict: {
      type: DataTypes.ENUM('compliant', 'non_compliant', 'insufficient_data'),
      allowNull: true,
    },
    current_verdict: {
      type: DataTypes.ENUM('compliant', 'non_compliant', 'insufficient_data'),
      allowNull: false,
    },
    check_key: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    previous_value: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    current_value: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    limit_value: {
      type: DataTypes.STRING(120),
      allowNull: true,
    },
    headline: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    detail_text: {
      type: DataTypes.STRING(500),
      allowNull: false,
    },
    factual_summary: {
      type: DataTypes.STRING(500),
      allowNull: false,
    },
    financial_data_date: {
      type: DataTypes.DATEONLY,
      allowNull: true,
    },
    detected_at: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
  },
  {
    sequelize,
    modelName: 'ComplianceChange',
    tableName: 'compliance_changes',
    timestamps: true,
    underscored: true,
  }
);

export default ComplianceChange;
