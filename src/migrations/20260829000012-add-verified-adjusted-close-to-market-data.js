/**
 * Migration: Add adjusted_close and verified_at columns to market_data table
 * Only populated by the verified after-close Alpaca SIP (adjustment=all) sync.
 */
export default {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('market_data', 'adjusted_close', {
      type: Sequelize.DECIMAL(12, 4),
      allowNull: true,
    });

    await queryInterface.addColumn('market_data', 'verified_at', {
      type: Sequelize.DATE,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('market_data', 'verified_at');
    await queryInterface.removeColumn('market_data', 'adjusted_close');
  },
};
