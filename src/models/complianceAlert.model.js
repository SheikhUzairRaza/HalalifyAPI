import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../config/db.js';

export class ComplianceAlert extends Model {}

ComplianceAlert.init(
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: 'users', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    stock_id: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: 'stocks', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    change_id: {
      type: DataTypes.UUID,
      allowNull: false,
      references: { model: 'compliance_changes', key: 'id' },
      onDelete: 'CASCADE',
      onUpdate: 'CASCADE',
    },
    is_read: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false,
    },
    read_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    emailed_at: {
      type: DataTypes.DATE,
      allowNull: true,
    },
  },
  {
    sequelize,
    modelName: 'ComplianceAlert',
    tableName: 'compliance_alerts',
    timestamps: true,
    underscored: true,
    indexes: [
      {
        unique: true,
        fields: ['user_id', 'stock_id', 'change_id'],
        name: 'compliance_alerts_user_stock_change_unique',
      },
    ],
  }
);

export default ComplianceAlert;
